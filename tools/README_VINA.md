AutoDock Vina helper (tools/)

This folder contains `dock_with_vina_subprocess.py` — a Windows-friendly script that:
- Computes a reasonable docking box from a receptor PDB
- Prepares PDBQT via MGLTools if those scripts are available
- Calls the `vina` executable and writes a PDB of the top pose for loading into the web viewer

Quick setup (Windows, recommended via conda):

1) Create a Conda environment (optional but recommended):

   conda create -n vina-env python=3.10 -y
   conda activate vina-env

2) Install Vina (conda-forge) and Biopython

   conda install -c conda-forge vina biopython -y

   If you installed Vina this way, the `vina` executable should be on your PATH.

3) (Optional) Prepare receptor/ligand PDBQT with MGLTools (AutoDockTools)

   - Download and install MGLTools (MDL/AutoDockTools) or use the `prepare_receptor4.py` and `prepare_ligand4.py` scripts.
   - On Windows you may install MGLTools and ensure the `prepare_*` scripts are in your PATH or call them by full path.

If you cannot install MGLTools, prepare PDBQT using other pipelines (OpenBabel + manual charge assignment), or convert ligand to PDBQT using the tools you have.

How to run

1) If you already have prepared PDBQT files:

   python tools\dock_with_vina_subprocess.py --receptor receptor.pdb --ligand ligand.pdb --receptor-pdbqt receptor.pdbqt --ligand-pdbqt ligand.pdbqt --out docked_top.pdb

   3) Quick deploy into the web viewer `public/` folder

       If you want the produced PDB(s) to be copied into the `public/` folder so you can load them immediately in the browser viewer, use the `--deploy-public` flag and request multiple poses if desired:

       python tools\dock_with_vina_subprocess.py --receptor receptor.pdb --ligand ligand.pdb --receptor-pdbqt receptor.pdbqt --ligand-pdbqt ligand.pdbqt --out docked_top.pdb --n-poses 3 --deploy-public

       This will:
       - run Vina and produce `docked_top.pdbqt` and `docked_top.vina.log`
       - write `docked_top.pdb` (a simple PDB copy of coordinates)
       - write `docked_top_pose1.pdb`, `docked_top_pose2.pdb`, ... up to `--n-poses`
       - copy those pose PDB files into `acid/public/` so you can load them with the "Load ligand PDB" control in the viewer.

2) If you only have PDB files and MGLTools scripts are available in PATH, the script will try to call them to produce PDBQT automatically:

   python tools\dock_with_vina_subprocess.py --receptor receptor.pdb --ligand ligand.pdb --out docked_top.pdb

3) To use the web viewer

   - After the script finishes it will produce `docked_top.pdb` that you can load in the viewer using the ligand file input or by using `public/index.html` static preview.
   - You can serve the `public/` folder locally and open the viewer in the browser:

     cd acid\public
     python -m http.server 8080
     # open http://localhost:8080/ and load the `docked_top.pdb` using the file input

Troubleshooting

- If the script reports that `vina` is not found, ensure you installed Vina and that it is in your PATH (or pass --vina full\path\to\vina.exe).
- If MGLTools scripts are not found, prepare PDBQT externally or provide `--receptor-pdbqt` and `--ligand-pdbqt` paths.
- If Biopython is missing: `pip install biopython`

Notes

- This script performs rigid docking (ligand treated with rotatable bonds by the Vina engine). For better results ensure correct protonation/charges and prepare receptor/ligand carefully.
- The PDBQT->PDB conversion is minimal: it copies ATOM/HETATM lines so the web viewer (which parses ATOM/HETATM columns) can load the coordinates.
