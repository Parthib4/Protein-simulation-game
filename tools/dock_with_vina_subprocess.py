#!/usr/bin/env python3
"""
dock_with_vina_subprocess.py

Windows-friendly helper to run AutoDock Vina via subprocess.
- Computes a reasonable search box from a receptor PDB
- Prepares PDBQT files via MGLTools scripts if not already provided (optional)
- Calls the `vina` binary and writes out the resulting poses (PDBQT -> simple PDB)

Usage examples:
  python tools\dock_with_vina_subprocess.py --receptor receptor.pdb --ligand ligand.pdb --out out_pose.pdb

Requirements:
  - AutoDock Vina executable available as `vina` in PATH (or pass --vina path)
  - Biopython: pip install biopython
  - If you don't have receptor/ligand in PDBQT, install MGLTools (prepare_receptor4.py / prepare_ligand4.py) OR prepare PDBQT by other tools.

This script is intentionally conservative and provides helpful messages if tools are missing.
"""

import argparse
import os
import shutil
import subprocess
import sys
from math import ceil

try:
    from Bio.PDB import PDBParser
except Exception as e:
    print("ERROR: Biopython is required. Install with: pip install biopython")
    raise


def compute_center_and_box(pdb_path, margin=8.0):
    """Compute center (x,y,z) and box sizes (size_x,size_y,size_z) from a PDB file.
    margin (angstrom) is added to per-axis range to ensure coverage.
    """
    parser = PDBParser(QUIET=True)
    structure = parser.get_structure('R', pdb_path)
    coords = []
    for atom in structure.get_atoms():
        coords.append(atom.get_coord())
    if not coords:
        raise RuntimeError('No atoms found in ' + pdb_path)
    xs = [c[0] for c in coords]
    ys = [c[1] for c in coords]
    zs = [c[2] for c in coords]

    minx, maxx = min(xs), max(xs)
    miny, maxy = min(ys), max(ys)
    minz, maxz = min(zs), max(zs)

    center_x = (minx + maxx) / 2.0
    center_y = (miny + maxy) / 2.0
    center_z = (minz + maxz) / 2.0

    size_x = max(8.0, (maxx - minx) + margin)
    size_y = max(8.0, (maxy - miny) + margin)
    size_z = max(8.0, (maxz - minz) + margin)

    # Vina requires size values in angstroms (float)
    return (center_x, center_y, center_z), (size_x, size_y, size_z)


def prepare_with_mgltools(script_name, in_pdb, out_pdbqt):
    """Try to call an MGLTools prepare_* script (prepare_receptor4.py or prepare_ligand4.py).
    This requires that MGLTools is installed and the script is available in PATH.
    """
    if shutil.which(script_name) is None:
        print(f"MGLTools script '{script_name}' not found in PATH. Please install MGLTools or prepare PDBQT manually.")
        return False
    cmd = [script_name]
    # receptor vs ligand args differ slightly; provide both common forms
    if 'receptor' in script_name.lower():
        cmd += ['-r', in_pdb, '-o', out_pdbqt]
    else:
        cmd += ['-l', in_pdb, '-o', out_pdbqt]
    print('Running:', ' '.join(cmd))
    try:
        subprocess.run(cmd, check=True)
        return True
    except subprocess.CalledProcessError as e:
        print('Error running', script_name, e)
        return False


def run_vina(vina_exec, receptor_pdbqt, ligand_pdbqt, center, box_size, out_pdbqt, log_file, exhaustiveness=8, num_modes=10):
    cx, cy, cz = center
    sx, sy, sz = box_size
    cmd = [
        vina_exec,
        '--receptor', receptor_pdbqt,
        '--ligand', ligand_pdbqt,
        '--center_x', str(cx), '--center_y', str(cy), '--center_z', str(cz),
        '--size_x', str(sx), '--size_y', str(sy), '--size_z', str(sz),
        '--out', out_pdbqt,
        '--log', log_file,
        '--exhaustiveness', str(exhaustiveness),
        '--num_modes', str(num_modes)
    ]
    print('Running Vina:')
    print(' '.join(cmd))
    subprocess.run(cmd, check=True)


def pdbqt_to_pdb(pdbqt_in, pdb_out):
    """Convert PDBQT to a simple PDB by copying ATOM/HETATM lines. This preserves coordinates.
    It won't transfer charges or torsion records, but it produces a PDB the viewer can parse.
    """
    if not os.path.exists(pdbqt_in):
        raise RuntimeError('Input PDBQT not found: ' + pdbqt_in)
    with open(pdbqt_in, 'r') as inp, open(pdb_out, 'w') as out:
        for line in inp:
            # PDBQT still uses ATOM/HETATM record prefixes; copy those
            if line.startswith('ATOM') or line.startswith('HETATM') or line.startswith('END') or line.startswith('TER'):
                # Some PDBQT lines may contain extra fields; truncate/pad to PDB format approx
                out.write(line[:80].rstrip() + '\n')
    print('Wrote PDB:', pdb_out)


def parse_vina_energies_from_log(log_file):
    energies = []
    if not os.path.exists(log_file):
        return energies
    with open(log_file, 'r') as f:
        for line in f:
            line = line.strip()
            # Vina log lines often contain: "1	-7.2	0.000"
            # Or the output PDBQT contains remark lines like: "REMARK VINA RESULT: -7.2 0.000 0.000"
            if line.startswith('REMARK VINA RESULT'):
                parts = line.split()
                try:
                    e = float(parts[3])
                    energies.append(e)
                except Exception:
                    pass
            elif line and line[0].isdigit() and '\t' in line:
                # try tab-separated table
                try:
                    parts = line.split()
                    e = float(parts[1])
                    energies.append(e)
                except Exception:
                    pass
    return energies


def main():
    p = argparse.ArgumentParser(description='Run AutoDock Vina (subprocess) and produce a PDB pose output for viewer')
    p.add_argument('--receptor', required=True, help='Receptor PDB (or PDBQT if you already have)')
    p.add_argument('--ligand', required=True, help='Ligand PDB (or PDBQT if you already have)')
    p.add_argument('--receptor-pdbqt', help='Optional prepared receptor PDBQT (skip prepare step)')
    p.add_argument('--ligand-pdbqt', help='Optional prepared ligand PDBQT (skip prepare step)')
    p.add_argument('--out', default='vina_out_pose.pdb', help='Output PDB filename for the top pose')
    p.add_argument('--deploy-public', action='store_true', help='Copy produced PDB(s) into the public/ folder for immediate viewer use')
    p.add_argument('--n-poses', type=int, default=1, help='Number of top poses to export as separate PDB files (default: 1)')
    p.add_argument('--vina', default='vina', help='Path to vina executable (or "vina" if in PATH)')
    p.add_argument('--exhaustiveness', type=int, default=8)
    p.add_argument('--num-modes', type=int, default=9)
    p.add_argument('--margin', type=float, default=8.0, help='Margin angstroms to add around receptor bounding box')
    args = p.parse_args()

    receptor = args.receptor
    ligand = args.ligand

    receptor_pdbqt = args.receptor_pdbqt or (os.path.splitext(receptor)[0] + '.pdbqt')
    ligand_pdbqt = args.ligand_pdbqt or (os.path.splitext(ligand)[0] + '.pdbqt')

    # ensure receptor_pdbqt exists or try to prepare it with MGLTools
    if not os.path.exists(receptor_pdbqt):
        print('Prepared receptor PDBQT not found at', receptor_pdbqt)
        print('Attempting to call MGLTools prepare_receptor4.py (if available)...')
        ok = prepare_with_mgltools('prepare_receptor4.py', receptor, receptor_pdbqt)
        if not ok:
            print('\nCould not prepare receptor PDBQT automatically.\nPlease create', receptor_pdbqt, 'manually (MGLTools or other).')
            sys.exit(1)

    if not os.path.exists(ligand_pdbqt):
        print('Prepared ligand PDBQT not found at', ligand_pdbqt)
        print('Attempting to call MGLTools prepare_ligand4.py (if available)...')
        ok = prepare_with_mgltools('prepare_ligand4.py', ligand, ligand_pdbqt)
        if not ok:
            print('\nCould not prepare ligand PDBQT automatically.\nPlease create', ligand_pdbqt, 'manually (MGLTools or other).')
            sys.exit(1)

    # compute center/box using receptor PDB (not PDBQT) if possible
    try:
        center, box_size = compute_center_and_box(receptor, margin=args.margin)
        print('Computed center:', center, 'box_size:', box_size)
    except Exception as e:
        print('Failed to compute center/box from receptor PDB:', e)
        print('Using fallback center (0,0,0) and box 22A cubed')
        center = (0.0, 0.0, 0.0)
        box_size = (22.0, 22.0, 22.0)

    out_pdbqt = os.path.splitext(args.out)[0] + '.pdbqt'
    log_file = os.path.splitext(args.out)[0] + '.vina.log'

    # run vina
    try:
        run_vina(args.vina, receptor_pdbqt, ligand_pdbqt, center, box_size, out_pdbqt, log_file, exhaustiveness=args.exhaustiveness, num_modes=args.num_modes)
    except Exception as e:
        print('Vina run failed:', e)
        sys.exit(2)

    # convert top poses to PDB so the viewer can load them
    pdb_out = args.out
    pdbqt_to_pdb(out_pdbqt, pdb_out)

    energies = parse_vina_energies_from_log(log_file)
    print('\nVina reported energies (kcal/mol):', energies[:min(10, len(energies))])

    # If requested, split the PDBQT output into separate pose files (MODEL/ENDMDL or REMARK markers)
    if args.n_poses and args.n_poses > 0:
        try:
            written = split_and_write_poses(out_pdbqt, args.n_poses, args.deploy_public)
            if written:
                print('Wrote pose files:', written)
        except Exception as e:
            print('Warning: failed to split poses:', e)

    # Optionally copy the main PDB into public/ for quick viewer loading
    if args.deploy_public:
        public_dir = os.path.join(os.path.dirname(os.path.dirname(__file__)), 'public')
        if not os.path.isdir(public_dir):
            print('Public folder not found, skipping deploy to public/.')
        else:
            target = os.path.join(public_dir, os.path.basename(pdb_out))
            shutil.copyfile(pdb_out, target)
            print('Copied', pdb_out, '->', target)
            # Also copy a well-known filename the viewer will attempt to auto-load
            auto_name = os.path.join(public_dir, 'auto_ligand.pdb')
            try:
                shutil.copyfile(pdb_out, auto_name)
                print('Copied', pdb_out, '->', auto_name, '(for auto-loading in viewer)')
            except Exception as e:
                print('Failed to copy auto_ligand.pdb:', e)

    print('Output PDB for viewer:', pdb_out)
    print('Log file:', log_file)

    print('\nDone.')


def split_and_write_poses(pdbqt_path, n_poses, deploy_public=False):
    """Split a multi-model PDBQT into separate PDB files for the top n poses.
    Tries to detect MODEL/ENDMDL blocks. If those are absent, it splits by 'REMARK VINA RESULT' markers.
    """
    with open(pdbqt_path, 'r') as f:
        lines = f.readlines()

    models = []
    cur = []
    in_model = False
    for ln in lines:
        if ln.startswith('MODEL'):
            if cur:
                models.append(cur)
            cur = [ln]
            in_model = True
            continue
        if ln.startswith('ENDMDL'):
            cur.append(ln)
            models.append(cur)
            cur = []
            in_model = False
            continue
        # fallback splitting: if REMARK VINA RESULT occurs treat it as model separator
        if ln.startswith('REMARK VINA RESULT') and not in_model:
            if cur:
                models.append(cur)
            cur = [ln]
            continue
        cur.append(ln)
    if cur:
        models.append(cur)

    if not models:
        raise RuntimeError('No models/poses found in ' + pdbqt_path)

    out_files = []
    for i, model_lines in enumerate(models[:n_poses]):
        name = os.path.splitext(pdbqt_path)[0] + f'_pose{i+1}.pdb'
        with open(name, 'w') as out:
            for ln in model_lines:
                if ln.startswith('ATOM') or ln.startswith('HETATM') or ln.startswith('TER') or ln.startswith('END'):
                    out.write(ln[:80].rstrip() + '\n')
        out_files.append(name)
        print('Wrote pose PDB:', name)
        if deploy_public:
            public_dir = os.path.join(os.path.dirname(os.path.dirname(__file__)), 'public')
            if os.path.isdir(public_dir):
                target = os.path.join(public_dir, os.path.basename(name))
                shutil.copyfile(name, target)
                print('Copied', name, '->', target)
    return out_files

if __name__ == '__main__':
    main()
