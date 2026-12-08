# FlightGear A320neo model (source)

These files are the source of `public/models/a320neo.glb`.

- Upstream: https://github.com/legoboyvdlp/A320-family
- Commit: 26555dec7e55f09c1f9cff0a8f4cde503baa105a (2026-11-23)
- License: GNU GPL v2 (see `LICENSE` and `README.copyright.md`).
- Only the files the converter reads are kept here, at their upstream paths. Real airline liveries are not included.

Rebuild (Blender 4+ and Node). Repaint first, from the upstream textures:

    python3 scripts/a320-livery.py <upstream A320-family>/Models third_party/flightgear/a320neo/Models
    blender -b --python-exit-code 1 -P scripts/fg2gltf.py -- scripts/fg/a320neo.json third_party/flightgear/a320neo a320neo-raw.glb
    npx -y @gltf-transform/cli@4 optimize a320neo-raw.glb public/models/a320neo.glb --compress meshopt --texture-compress webp --texture-size 2048 --join-named false

Changes from upstream:

- `Models/Fuselage/res/Fuse-Main.png`: the green factory primer is repainted in the made-up Cielo MX livery (white
  fuselage, gray wings and belly fairing, dark blue fin with a sun ring, "CIELO MX" titles). The real registration N680AW
  is replaced by the made-up XA-CMX (2026-12-08, `scripts/a320-livery.py`).
- `Models/Fuselage/res/engine-leap1a.png`: the engine maker's badges are painted out (2026-12-08, same script).
- In the converted file, effects, lights, ground services, the head-up display glass and the cockpit window glass are
  left out (see `scripts/fg/a320neo.json`). Ailerons, elevators, rudder, flaps, slats, gear and gear doors are separate
  nodes that the app moves. The cockpit screens stay blank.
