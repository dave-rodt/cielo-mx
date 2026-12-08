# FlightGear P-51D Mustang model (source)

These files are the source of `public/models/p51d.glb`.

- Upstream: https://github.com/zaretto/p51d
- Commit: bf94556c1be8941e21e6828b980737bb143efd5e (2018-04-15)
- License: GNU GPL v2 (see `COPYING`). Authors: Jim Wilson, Jon Berndt, Hal V. Engel and onox (`<author>` in `p51d-jsbsim-set.xml`).
- Only the files the converter reads are kept here, at their upstream paths, plus `p51d-jsbsim.xml` (center of gravity, gear and eye points) and `Sim/views.xml` (pilot view).

Rebuild (Blender 4+ and Node):

    blender -b --python-exit-code 1 -P scripts/fg2gltf.py -- scripts/fg/p51d.json third_party/flightgear/p51d p51d-raw.glb
    npx -y @gltf-transform/cli@4 optimize p51d-raw.glb public/models/p51d.glb --compress meshopt --texture-compress webp --texture-size 2048 --join-named false

Changes from upstream: no source file is changed. In the converted file, geometry and textures are merged into one glTF file; the pilot figure, still propeller, lights, effects, stores and ground equipment are left out (see `scripts/fg/p51d.json`). Gauge needles, stick, pedals, throttle, gear, flaps and control surfaces are separate nodes that the app moves.
