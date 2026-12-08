# FlightGear Cessna 172P model (source)

These files are the source of `public/models/c172p.glb`.

- Upstream: https://github.com/c172p-team/c172p
- Commit: 66ae50bd092ab2487caea3f53fbee7640920cdb9 (2026-11-24)
- License: GNU GPL v2 (see `LICENSE`). Authors: see `<author>` in `c172p-set.xml` and `Thanks`.
- Only the files the converter reads are kept here, at their upstream paths.

Rebuild (Blender 4+ and Node):

    blender -b --python-exit-code 1 -P scripts/fg2gltf.py -- scripts/fg/c172p.json third_party/flightgear/c172p c172p-raw.glb
    npx -y @gltf-transform/cli@4 optimize c172p-raw.glb public/models/c172p.glb --compress meshopt --texture-compress webp --texture-size 2048 --join-named false

Changes from upstream:

- `Models/fuselage.png`: the registration 4X-CHV is replaced by the made-up XB-CMX (2026-12-08).
- `Models/tail.png`: the maker's logo and model name are painted out (2026-12-08).
- `Models/panel.png`: the registration placard reads XB-CMX (2026-12-08).
- `Models/wing.png`: the registration under both wings reads XB-CMX (2026-12-08).
- In the converted file, geometry and textures are merged into one glTF file, and lights, glass, hotspots, the still propeller and the radio digit strips are left out (see `scripts/fg/c172p.json`). Gauge needles, yoke, pedals, throttle, clock and control surfaces are separate nodes that the app moves.
