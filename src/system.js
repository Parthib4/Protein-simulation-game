import React, { useEffect, useRef, useState } from "react";
import * as THREE from "three";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls";
import { parsePDBtoCA } from "./parse";

// ---- physics helpers (vector ops on plain objects) ----
const MIN_DIST = 1e-3;
const residueCharge = { ARG:1, LYS:1, ASP:-1, GLU:-1 };
function v3(x=0,y=0,z=0){ return {x,y,z}; }
function vadd(a,b){ return {x:a.x+b.x,y:a.y+b.y,z:a.z+b.z}; }
function vsub(a,b){ return {x:a.x-b.x,y:a.y-b.y,z:a.z-b.z}; }
function vmul(a,s){ return {x:a.x*s,y:a.y*s,z:a.z*s}; }
function vdot(a,b){ return a.x*b.x + a.y*b.y + a.z*b.z; }
function vlen(a){ return Math.sqrt(Math.max(0, vdot(a,a))); }
function vzero(a){ a.x=0;a.y=0;a.z=0; return a; }
function clampR(r){ return (r < MIN_DIST) ? MIN_DIST : r; }
function randn_bm(){ let u=0,v=0; while(u===0) u=Math.random(); while(v===0) v=Math.random(); return Math.sqrt(-2*Math.log(u))*Math.cos(2*Math.PI*v); }

// ---- System component ----
export default function System(){
  const mountRef = useRef(null);
  const threeRef = useRef({});
  // UI state (display only)
  const [dtVal, setDtVal] = useState(1.0);
  const [tempVal, setTempVal] = useState(300);
  const [epsVal, setEpsVal] = useState(1.0);
  const [gammaVal, setGammaVal] = useState(0.2);
  const [running, setRunning] = useState(false);
  const [stats, setStats] = useState({ step:0, K:0, U:0, E:0 });

  useEffect(() => {
    // initialization (Three)
    const container = mountRef.current;
    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(45, container.clientWidth/container.clientHeight, 0.1, 2000);
    camera.position.set(0, 20, 40);

    const renderer = new THREE.WebGLRenderer({ antialias:true });
    renderer.setSize(container.clientWidth, container.clientHeight);
    renderer.setClearColor(0x071025, 1);
    container.appendChild(renderer.domElement);

    const controls = new OrbitControls(camera, renderer.domElement);
    controls.target.set(0,0,0); controls.update();

    scene.add(new THREE.AmbientLight(0x5a6f8a, 0.6));
    const l1 = new THREE.DirectionalLight(0xffffff, 0.8); l1.position.set(10,20,10); scene.add(l1);

    // groups
    const beadGroup = new THREE.Group(); scene.add(beadGroup);
    const bondGroup = new THREE.Group(); scene.add(bondGroup);
    const nbGroup = new THREE.Group(); scene.add(nbGroup);
    const traceGroup = new THREE.Group(); scene.add(traceGroup);

    // raycaster for dragging
    const ray = new THREE.Raycaster();
    const pointer = new THREE.Vector2();
    let dragging = null; // {index, offset:Vector3}
    let mouseDown = false;

    // simulation state
    let particles = []; // {pos, vel, force, mass, charge, mesh}
    let bonds = []; // [i,j]
    let stepCount = 0;

    // params (kept in threeRef.params to be mutable from UI)
    const params = {
      dt: dtVal, temp: tempVal, eps: epsVal, sigma:1.0,
      kbond:100, r0:1.5, gamma: gammaVal, cutoff:6.0
    };

    threeRef.current = { scene, camera, renderer, controls, particles, bonds, params, beadGroup, bondGroup, nbGroup, traceGroup, setRunning };

    // ---------- create meshes ----------
    function createMeshes(){
      beadGroup.clear(); bondGroup.clear(); nbGroup.clear(); traceGroup.clear();
      const beadGeom = new THREE.SphereGeometry(0.6, 12, 10);
      const posAttr = [];
      for(let i=0;i<particles.length;i++){
        const p = particles[i];
        const color = (p.charge>0) ? 0xffb3b3 : (p.charge<0 ? 0xb3d9ff : 0xdadada);
        const mat = new THREE.MeshStandardMaterial({ color, metalness:0.2, roughness:0.6 });
        const mesh = new THREE.Mesh(beadGeom, mat);
        mesh.position.set(p.pos.x, p.pos.y, p.pos.z);
        mesh.userData.index = i;
        beadGroup.add(mesh);
        p.mesh = mesh;
      }
      // bonds (cylinders)
      const cylGeom = new THREE.CylinderGeometry(0.12,0.12,1,8);
      const cylMat = new THREE.MeshStandardMaterial({ color:0x7f9bb3 });
      for(let b of bonds){
        const mesh = new THREE.Mesh(cylGeom, cylMat);
        bondGroup.add(mesh);
      }
      updateTrace();
    }

    function updateTrace(){
      traceGroup.clear();
      if(particles.length<2) return;
      const pts = particles.map(p => new THREE.Vector3(p.pos.x, p.pos.y, p.pos.z));
      const geom = new THREE.BufferGeometry().setFromPoints(pts);
      const mat = new THREE.LineDashedMaterial({ color:0xa8c8ff, dashSize:0.2, gapSize:0.1 });
      const line = new THREE.Line(geom, mat);
      line.computeLineDistances();
      traceGroup.add(line);
    }

    function syncMeshes(){
      for(let i=0;i<particles.length;i++){
        const p = particles[i];
        if(p.mesh) p.mesh.position.set(p.pos.x, p.pos.y, p.pos.z);
      }
      // bonds transform
      let bi = 0;
      for(let b of bonds){
        const i = b[0], j = b[1];
        const mesh = bondGroup.children[bi++];
        const a = particles[i].pos, bb = particles[j].pos;
        const va = new THREE.Vector3(a.x,a.y,a.z), vb = new THREE.Vector3(bb.x,bb.y,bb.z);
        const mid = new THREE.Vector3().addVectors(va, vb).multiplyScalar(0.5);
        const diff = new THREE.Vector3().subVectors(vb, va);
        const len = diff.length();
        mesh.position.copy(mid);
        const axis = new THREE.Vector3(0,1,0);
        const dir = diff.clone().normalize();
        mesh.quaternion.setFromUnitVectors(axis, dir);
        mesh.scale.set(1, len, 1);
      }

      // nonbond lines
      nbGroup.clear();
      const showNon = document.getElementById('show-nonbond')?.checked;
      if(showNon){
        const mat = new THREE.LineBasicMaterial({ color:0xffffff, opacity:0.08, transparent:true });
        for(let i=0;i<particles.length;i++){
          for(let j=i+2;j<particles.length;j++){
            const a=particles[i].pos, b=particles[j].pos;
            const d = vlen(vsub(a,b));
            if(d < params.cutoff*1.0){
              const geom = new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(a.x,a.y,a.z), new THREE.Vector3(b.x,b.y,b.z)]);
              const line = new THREE.Line(geom, mat);
              nbGroup.add(line);
            }
          }
        }
      }
      updateTrace();
    }

    // ---------- force computation (corrected LJ) ----------
    function computeForces(){
      for(let p of particles) vzero(p.force);
      // bonds
      const k = params.kbond, r0 = params.r0;
      for(let b of bonds){
        const i = b[0], j = b[1];
        const pi = particles[i], pj = particles[j];
        const rij = vsub(pj.pos, pi.pos);
        let dist = vlen(rij) || MIN_DIST;
        const dr = dist - r0;
        const fm = -k * dr / dist;
        const f = vmul(rij, fm);
        pi.force = vadd(pi.force, f);
        pj.force = vsub(pj.force, f);
      }
      // nonbonded LJ + Coulomb
      const cutoff2 = params.cutoff * params.cutoff;
      const sigma = params.sigma;
      const eps = params.eps;
      const kq = 5.0;
      for(let i=0;i<particles.length;i++){
        for(let j=i+2;j<particles.length;j++){
          const pi = particles[i], pj = particles[j];
          const rij = vsub(pj.pos, pi.pos);
          const r2 = vdot(rij, rij);
          if(r2 > cutoff2) continue;
          let r = Math.sqrt(r2) || MIN_DIST;
          r = clampR(r);
          const sr6 = Math.pow(sigma/r, 6);
          const sr12 = sr6 * sr6;
          // force magnitude per component: 24*eps*(2*sr12 - sr6)/(r*r) * rij
          const forceScalar = 24 * eps * (2*sr12 - sr6) / (r * r);
          const fLJ = vmul(rij, forceScalar);
          // Coulomb vector
          const q1 = pi.charge, q2 = pj.charge;
          let fC = {x:0,y:0,z:0};
          if(q1 !== 0 && q2 !== 0){
            const fCscalar = kq * (q1 * q2) / (r * r * r); // multiply rij to get vector
            fC = vmul(rij, fCscalar);
          }
          const total = vadd(fLJ, fC);
          pi.force = vadd(pi.force, total);
          pj.force = vsub(pj.force, total);
        }
      }
    }

    // ---------- integrator (velocity verlet + OU thermostat) ----------
    function integrate(dt){
      for(let p of particles){
        const ax = p.force.x / p.mass, ay = p.force.y / p.mass, az = p.force.z / p.mass;
        p.vel.x += 0.5 * ax * dt;
        p.vel.y += 0.5 * ay * dt;
        p.vel.z += 0.5 * az * dt;
        p.pos.x += p.vel.x * dt;
        p.pos.y += p.vel.y * dt;
        p.pos.z += p.vel.z * dt;
      }
      computeForces();
      for(let p of particles){
        const ax = p.force.x / p.mass, ay = p.force.y / p.mass, az = p.force.z / p.mass;
        p.vel.x += 0.5 * ax * dt;
        p.vel.y += 0.5 * ay * dt;
        p.vel.z += 0.5 * az * dt;
        // Langevin OU
        const gamma = params.gamma;
        if(gamma > 0){
          const kB = 1.0, T = params.temp;
          const c = Math.exp(-gamma * dt);
          const sigmaV = Math.sqrt((1 - c*c) * (kB * T / p.mass));
          p.vel.x = p.vel.x * c + sigmaV * randn_bm();
          p.vel.y = p.vel.y * c + sigmaV * randn_bm();
          p.vel.z = p.vel.z * c + sigmaV * randn_bm();
        }
      }
    }

    // ---------- energies ----------
    function computeEnergies(){
      let K=0, U=0;
      for(let p of particles){
        const v2 = vdot(p.vel, p.vel);
        K += 0.5 * p.mass * v2;
      }
      for(let b of bonds){
        const i=b[0], j=b[1];
        const r = vlen(vsub(particles[i].pos, particles[j].pos)) || MIN_DIST;
        const dr = r - params.r0;
        U += 0.5 * params.kbond * dr * dr;
      }
      const cutoff2 = params.cutoff * params.cutoff;
      for(let i=0;i<particles.length;i++){
        for(let j=i+2;j<particles.length;j++){
          const pi = particles[i], pj = particles[j];
          const r = vlen(vsub(pi.pos, pj.pos)) || MIN_DIST;
          if(r*r > cutoff2) continue;
          const sr6 = Math.pow(params.sigma / r, 6);
          U += 4 * params.eps * (sr6 * sr6 - sr6);
          const q1=pi.charge, q2=pj.charge;
          if(q1 !== 0 && q2 !== 0) U += 5.0 * (q1*q2) / r;
        }
      }
      return {K,U, E: K+U};
    }

    // ---------- simulation step ----------
    function simStep(){
      if(particles.length === 0) return;
      const dt = params.dt;
      const sub = Math.max(1, Math.round(dt / 0.5));
      const dts = dt / sub;
      for(let s=0;s<sub;s++){
        computeForces();
        integrate(dts);
      }
      stepCount++;
      syncMeshes();
      const en = computeEnergies();
      // update stats reactive (throttled via setTimeout)
      setStats({ step: stepCount, K: en.K, U: en.U, E: en.E });
    }

    // animate
    let animId = null;
    function animate(){
      if(threeRef.current.isRunning) {
        simStep();
      }
      controls.update();
      renderer.render(scene, camera);
      animId = requestAnimationFrame(animate);
    }
    threeRef.current.isRunning = false;
    animId = requestAnimationFrame(animate);

    // ---------- system control helpers ----------
    function clearSystem(){
      particles = []; bonds = [];
      beadGroup.clear(); bondGroup.clear(); nbGroup.clear(); traceGroup.clear();
      stepCount = 0;
      setStats({ step:0, K:0, U:0, E:0 });
    }

    function buildFromCoords(coords){
      clearSystem();
      for(let i=0;i<coords.length;i++){
        const c = coords[i];
        const p = {
          pos: { x:c.x, y:c.y, z:c.z },
          vel: { x:(Math.random()-0.5)*0.2, y:(Math.random()-0.5)*0.2, z:(Math.random()-0.5)*0.2 },
          force: { x:0, y:0, z:0 },
          mass: 1.0,
          charge: residueCharge[c.resname] || 0,
          resname: c.resname || 'UNK'
        };
        particles.push(p);
      }
      for(let i=0;i<particles.length-1;i++) bonds.push([i,i+1]);
      createMeshes();
      centerView();
    }

    function generateRandomChain(n){
      const coords = [];
      for(let i=0;i<n;i++){
        coords.push({ x: i*params.r0*1.05 + (Math.random()-0.5)*0.2, y:(Math.random()-0.5)*0.2, z:(Math.random()-0.5)*0.2, resname: randomResidue(), chain:'A', resSeq:i+1 });
      }
      buildFromCoords(coords);
    }
    function randomResidue(){
      const keys = Object.keys(residueCharge);
      const others = ['ALA','GLY','SER','PHE','TYR','TRP','ASN'];
      const pool = keys.concat(others);
      return pool[Math.floor(Math.random()*pool.length)];
    }

    // center view
    function centerView(){
      if(particles.length===0) return;
      let cx=0, cy=0, cz=0;
      for(let p of particles){ cx+=p.pos.x; cy+=p.pos.y; cz+=p.pos.z; }
      cx/=particles.length; cy/=particles.length; cz/=particles.length;
      controls.target.set(cx,cy,cz);
      camera.position.set(cx+20, cy+10, cz+40);
      controls.update();
    }

    // drag handlers: pick sphere, attach to cursor, update particle pos & zero vel
    function getIntersects(clientX, clientY){
      const rect = renderer.domElement.getBoundingClientRect();
      pointer.x = ((clientX - rect.left) / rect.width) * 2 - 1;
      pointer.y = - ((clientY - rect.top) / rect.height) * 2 + 1;
      ray.setFromCamera(pointer, camera);
      return ray.intersectObjects(beadGroup.children, true);
    }

    function onPointerDown(e){
      mouseDown = true;
      const hits = getIntersects(e.clientX, e.clientY);
      if(hits.length>0){
        const hit = hits[0];
        const mesh = hit.object;
        const idx = mesh.userData.index;
        // store dragging with offset
        const worldPos = hit.point;
        const p = particles[idx];
        const offset = new THREE.Vector3().subVectors(new THREE.Vector3(p.pos.x,p.pos.y,p.pos.z), worldPos);
        dragging = { index: idx, offset };
        // reduce simulation effect on that bead
        p.vel = { x:0, y:0, z:0 };
      }
    }
    function onPointerMove(e){
      if(!mouseDown || !dragging) return;
      const hits = getIntersects(e.clientX, e.clientY);
      // choose point on camera plane if no hit
      const planePoint = ray.ray.origin.clone().add(ray.ray.direction.clone().multiplyScalar(10));
      const worldPos = hits.length>0 ? hits[0].point.clone() : planePoint;
      const newPos = worldPos.add(dragging.offset);
      const p = particles[dragging.index];
      p.pos.x = newPos.x; p.pos.y = newPos.y; p.pos.z = newPos.z;
      p.vel = { x:0, y:0, z:0 };
      syncMeshes();
    }
    function onPointerUp(e){
      mouseDown = false;
      dragging = null;
    }

    renderer.domElement.addEventListener('pointerdown', onPointerDown);
    window.addEventListener('pointermove', onPointerMove);
    window.addEventListener('pointerup', onPointerUp);

    // expose controls via DOM for UI buttons
    container.buildFromCoords = buildFromCoords;
    container.generateRandomChain = generateRandomChain;
    container.clearSystem = clearSystem;
    container.startSim = () => { threeRef.current.isRunning = true; setRunning(true); };
    container.pauseSim = () => { threeRef.current.isRunning = false; setRunning(false); };
    container.stepSim = () => { simStep(); renderer.render(scene, camera); };
    container.resetSim = () => {
      threeRef.current.isRunning = false; setRunning(false);
      stepCount = 0;
      for(let p of particles){ p.vel = {x:0,y:0,z:0}; }
      setStats({ step:0, K:0, U:0, E:0 });
    };
    container.centerView = centerView;
    container.setParams = (pupdate) => {
      Object.assign(params, pupdate);
      // reflect to state hooks
      setDtVal(params.dt); setTempVal(params.temp); setEpsVal(params.eps); setGammaVal(params.gamma);
    };

    // demo chain
    generateRandomChain(30);

    // handle resize
    function onWindowResize(){
      camera.aspect = container.clientWidth / container.clientHeight;
      camera.updateProjectionMatrix();
      renderer.setSize(container.clientWidth, container.clientHeight);
    }
    window.addEventListener('resize', onWindowResize);

    // cleanup on unmount
    return () => {
      cancelAnimationFrame(animId);
      renderer.domElement.removeEventListener('pointerdown', onPointerDown);
      window.removeEventListener('pointermove', onPointerMove);
      window.removeEventListener('pointerup', onPointerUp);
      window.removeEventListener('resize', onWindowResize);
      container.innerHTML = "";
    };

  }, []);

  // UI event handlers (call the functions exposed on mountRef.current)
  const handleGenerate = () => {
    const n = parseInt(document.getElementById('res-count').value) || 30;
    mountRef.current.generateRandomChain(n);
  };
  const handleFile = (ev) => {
    const f = ev.target.files && ev.target.files[0];
    if(!f) return;
    const reader = new FileReader();
    reader.onload = (e) => {
      const coords = parsePDBtoCA(e.target.result);
      if(coords.length === 0){ alert('No Cα found'); return; }
      mountRef.current.buildFromCoords(coords);
    };
    reader.readAsText(f);
  };
  const updateParam = (k,v) => {
    if(mountRef.current) mountRef.current.setParams({ [k]: v });
    if(k === 'dt') setDtVal(v);
    if(k === 'temp') setTempVal(v);
    if(k === 'eps') setEpsVal(v);
    if(k === 'gamma') setGammaVal(v);
  };

  return (
    <>
      <div className="viewer" ref={mountRef} style={{minWidth:0}}>
        {/* Three renderer mounts here */}
      </div>

      <div className="panel">
        <h1>In-Browser MD — Coarse-Grained (Cα)</h1>

        <label>Load PDB (Cα)</label>
        <input className="file-input" type="file" accept=".pdb,text/plain" onChange={handleFile} />

        <label className="small">Or generate random chain</label>
        <div className="row">
          <input id="res-count" type="number" defaultValue={30} min={5} max={1000} />
          <button onClick={handleGenerate}>Generate</button>
        </div>

        <div className="controls-block">
          <label>Timestep (dt)</label>
          <input type="range" min="0.1" max="4" step="0.1" value={dtVal} onChange={(e)=>updateParam('dt', parseFloat(e.target.value))} />
          <div className="small">dt = {dtVal.toFixed(2)}</div>

          <label>Temperature</label>
          <input type="range" min="0" max="500" step="10" value={tempVal} onChange={(e)=>updateParam('temp', parseFloat(e.target.value))} />
          <div className="small">T = {tempVal}</div>

          <label>ε (LJ strength)</label>
          <input type="range" min="0" max="5" step="0.1" value={epsVal} onChange={(e)=>updateParam('eps', parseFloat(e.target.value))} />
          <div className="small">ε = {epsVal}</div>

          <label>γ (damping)</label>
          <input type="range" min="0" max="2" step="0.05" value={gammaVal} onChange={(e)=>updateParam('gamma', parseFloat(e.target.value))} />
          <div className="small">γ = {gammaVal.toFixed(2)}</div>

          <div className="row" style={{marginTop:12}}>
            <button onClick={()=>mountRef.current.startSim()} disabled={running}>Start</button>
            <button className="secondary" onClick={()=>mountRef.current.pauseSim()} disabled={!running}>Pause</button>
            <button className="secondary" onClick={()=>mountRef.current.stepSim()}>Step</button>
            <button className="secondary" onClick={()=>mountRef.current.resetSim()}>Reset</button>
          </div>
        </div>

        <div className="controls-block">
          <label>Display</label>
          <div className="row">
            <label className="small"><input id="show-bonds" type="checkbox" defaultChecked/> Bonds</label>
            <label className="small"><input id="show-nonbond" type="checkbox" defaultChecked/> Nonbond</label>
            <label className="small"><input id="show-trace" type="checkbox" defaultChecked/> Trace</label>
          </div>
        </div>

        <div className="controls-block">
          <h3 style={{margin:'8px 0 4px 0'}}>Simulation stats</h3>
          <div className="stat">Step: {stats.step}</div>
          <div className="stat">Kinetic (K): {stats.K.toFixed(3)}</div>
          <div className="stat">Potential (U): {stats.U.toFixed(3)}</div>
          <div className="stat">Total E: {stats.E.toFixed(3)}</div>
        </div>

        <footer>
          <div className="small">Drag atoms with mouse to reposition. This is for teaching & prototyping (not a production MD engine).</div>
        </footer>
      </div>
    </>
  );
}
