# FlightGear model (XML + AC3D files) to glTF, run inside Blender:
#   blender -b --python-exit-code 1 -P scripts/fg2gltf.py -- <config.json> <aircraft folder> <out.glb>
# Config (scripts/fg/*.json): {"model": XML or .ac path inside the aircraft folder,
#          "keepTop": [names of the top-level <model> entries to keep; omit to keep all],
#          "skipModels": [regex on <name> or <path>, any depth], "skipObjects": [regex on AC3D object names],
#          "keepNodes": [regex on object names kept as their own glTF node],
#          "animProps": [FlightGear properties the app can drive],
#          "rename": {aircraft-specific property: the standard FlightGear name the app drives},
#          "skipTextranslate": true to leave out parts a textranslate animation scrolls (radio digits: blank without it)}
# Rotate and translate animations on an animProps property are kept: the parts they move become glTF nodes "anim0",
# "anim1"... whose extras.anim is a JSON list of steps, outermost first, in the glTF frame (y up):
#   {"t": "r" rotate (degrees) or "t" translate (meters), "p": property, "f": factor, "o": offset, "tab": [[in, out]...],
#    "min", "max", "c": center, "a": axis}. Value = tab lookup, or p * f + o; then clamped to min..max.
# Parts with the same steps share one node. Everything else is joined into one node, "Airframe" (fewer draw calls).
# Places every sub-model with its <offsets> (as SimGear's model loader does) and bakes all vertices into the model frame
# (FlightGear body frame: x aft, y right, z up, meters). Object names are kept, for animating gauges later.
# AC3D format: https://www.inivis.com/ac3d/man/ac3dfileformat.html. FlightGear's loader turns AC3D's y-up into z-up
# (x stays, y = -ac z, z = ac y). Other animations (select, material, spin...) are ignored: list hidden parts in skipObjects.
# Animations: https://wiki.flightgear.org/Howto:Animate_models. SimGear puts each animation's transform right above the
# named part, so a file's first animation ends up outermost and a parent file's animations wrap its sub-models' ones.
import bpy, json, math, os, re, sys
import numpy as np
import xml.etree.ElementTree as ET
from mathutils import Matrix, Vector

args = sys.argv[sys.argv.index('--') + 1:]
cfg = json.load(open(args[0])); ROOT, OUT = args[1], args[2]
skip_models = [re.compile(r) for r in cfg.get('skipModels', [])]
skip_objects = [re.compile(r) for r in cfg.get('skipObjects', [])]
AC_TO_FG = Matrix(((1, 0, 0, 0), (0, 0, -1, 0), (0, 1, 0, 0), (0, 0, 0, 1)))

def resolve(path, here):
    if path.startswith('Aircraft/'):
        parts = path.split('/', 2)  # Aircraft/<name>/rest
        return os.path.join(ROOT, parts[2]) if len(parts) == 3 else None
    return os.path.normpath(os.path.join(here, path))

def offsets_matrix(el):
    if el is None: return Matrix.Identity(4)
    g = lambda k: float((el.findtext(k) or '0').strip() or 0)
    rad = math.radians
    # SimGear: rotate pitch (about y), then roll (about x), then heading (about z), then translate.
    rot = Matrix.Rotation(rad(g('heading-deg')), 4, 'Z') @ Matrix.Rotation(rad(g('roll-deg')), 4, 'X') @ Matrix.Rotation(rad(g('pitch-deg')), 4, 'Y')
    return Matrix.Translation((g('x-m'), g('y-m'), g('z-m'))) @ rot

mat_cache = {}
alpha_cache = {}
def alpha_kind(img):
    # 'opaque', 'cutout' (alpha only 0 or 1: decals, dial faces) or 'partial' (more than 2% of texels in between: glass, blur).
    if img.name not in alpha_cache:
        n = len(img.pixels); px = np.empty(n, np.float32); img.pixels.foreach_get(px); a = px[3::4]
        alpha_cache[img.name] = 'opaque' if a.min() > 0.99 else 'partial' if np.mean((a > 0.05) & (a < 0.95)) > 0.02 else 'cutout'
    return alpha_cache[img.name]
def material(ac_mat, tex_path, twosided):
    key = (id(ac_mat), tex_path, twosided)
    if key in mat_cache: return mat_cache[key]
    m = bpy.data.materials.new(ac_mat['name'] + ('_' + os.path.basename(tex_path) if tex_path else ''))
    m.use_nodes = True
    bsdf = m.node_tree.nodes['Principled BSDF']
    r, g, b = ac_mat['rgb']; alpha = 1 - ac_mat['trans']
    bsdf.inputs['Base Color'].default_value = (r, g, b, 1)
    bsdf.inputs['Roughness'].default_value = max(0.2, 1 - ac_mat['shi'] / 128)
    e = ac_mat['emis']; tn = None
    if tex_path and os.path.exists(tex_path):
        img = bpy.data.images.load(tex_path, check_existing=True); used.add(tex_path)
        tn = m.node_tree.nodes.new('ShaderNodeTexImage'); tn.image = img
        if (r, g, b) != (1, 1, 1):  # AC3D materials modulate the texture
            mix = m.node_tree.nodes.new('ShaderNodeMix'); mix.data_type = 'RGBA'; mix.blend_type = 'MULTIPLY'
            mix.inputs['Factor'].default_value = 1
            m.node_tree.links.new(tn.outputs['Color'], mix.inputs['A']); mix.inputs['B'].default_value = (r, g, b, 1)
            m.node_tree.links.new(mix.outputs['Result'], bsdf.inputs['Base Color'])
        else:
            m.node_tree.links.new(tn.outputs['Color'], bsdf.inputs['Base Color'])
        if img.channels == 4 and alpha_kind(img) != 'opaque':
            if alpha < 1 or alpha_kind(img) == 'partial':  # glass, propeller blur: see-through (glTF BLEND)
                m.node_tree.links.new(tn.outputs['Alpha'], bsdf.inputs['Alpha']); m.surface_render_method = 'BLENDED'
            else:  # dials, decals: cut-out at 50% (a Round node exports as glTF MASK), so opaque parts stay opaque
                rnd = m.node_tree.nodes.new('ShaderNodeMath'); rnd.operation = 'ROUND'
                m.node_tree.links.new(tn.outputs['Alpha'], rnd.inputs[0]); m.node_tree.links.new(rnd.outputs[0], bsdf.inputs['Alpha'])
    if max(e) > 0:  # self-lit (displays, lamps): the texture tints the glow, as in FlightGear (OpenGL modulates it)
        if tn: m.node_tree.links.new(tn.outputs['Color'], bsdf.inputs['Emission Color']); bsdf.inputs['Emission Strength'].default_value = max(e)
        else: bsdf.inputs['Emission Color'].default_value = (*e, 1); bsdf.inputs['Emission Strength'].default_value = 1
    if alpha < 1:
        bsdf.inputs['Alpha'].default_value = alpha; m.surface_render_method = 'BLENDED'
    m.use_backface_culling = not twosided
    mat_cache[key] = m
    return m

class Reader:
    def __init__(self, path):
        self.lines = open(path, encoding='latin-1').read().splitlines(); self.i = 0
    def next(self):
        while self.i < len(self.lines):
            l = self.lines[self.i]; self.i += 1
            if l.strip(): return l.strip()
        return None

def parse_mat(line):
    name = re.match(r'MATERIAL\s+"([^"]*)"', line).group(1)
    nums = lambda k, n: [float(x) for x in re.search(k + r'((?:\s+-?[\d.eE+-]+){%d})' % n, line).group(1).split()]
    return {'name': name, 'rgb': nums('rgb', 3), 'emis': nums('emis', 3), 'shi': nums('shi', 1)[0], 'trans': nums('trans', 1)[0]}

count = {'objects': 0, 'skipped': 0, 'tris': 0}
used = set()  # source files read (AC3D, XML, textures): listed next to the output, for the GPL source copy
parts = []  # every built object: {'o': Blender object, 'names': its AC names and sub-model names, 'xmls': ids of the XML files above it, 'steps': [...]}
def load_ac(path, world, names, xmls, skip_names=frozenset(), tex_dir=None):
    used.add(path); rd = Reader(path); here = tex_dir or os.path.dirname(path)  # textures: <texture-path> or the AC file's folder
    assert rd.next().startswith('AC3D'), path
    mats = []
    line = rd.next()
    while line.startswith('MATERIAL'):
        mats.append(parse_mat(line)); line = rd.next()
    def obj(line, parent_m, hidden_parent, names):
        kind = line.split()[1]
        name, tex, rep, off, rot, loc, verts, surfs = '', None, (1, 1), (0, 0), Matrix.Identity(3), Vector((0, 0, 0)), [], []
        while True:
            l = rd.next()
            if l is None: return  # some exporters promise more kids than the file holds; FlightGear stops at the end too
            t = l.split()
            if t[0] == 'name': name = l[5:].strip().strip('"')
            elif t[0] == 'data':
                n = int(t[1]); got = 0
                while got < n: got += len(rd.lines[rd.i]) + 1; rd.i += 1
            elif t[0] == 'texture':
                tex = os.path.join(here, l[8:].strip().strip('"').replace('\\', '/'))
                if not os.path.exists(tex): tex = os.path.join(here, os.path.basename(tex))  # like FlightGear, fall back to the file name
            elif t[0] == 'texrep': rep = (float(t[1]), float(t[2]))
            elif t[0] == 'texoff': off = (float(t[1]), float(t[2]))
            elif t[0] == 'rot': v = [float(x) for x in t[1:10]]; rot = Matrix((v[0:3], v[3:6], v[6:9])).transposed()
            elif t[0] == 'loc': loc = Vector([float(x) for x in t[1:4]])
            elif t[0] == 'numvert':
                for _ in range(int(t[1])): verts.append(Vector([float(x) for x in rd.next().split()[:3]]))
            elif t[0] == 'numsurf':
                for _ in range(int(t[1])):
                    flags = int(rd.next().split()[1], 0); mi = 0; refs = []
                    while True:
                        s = rd.next().split()
                        if s[0] == 'mat': mi = int(s[1])
                        elif s[0] == 'refs':
                            for _ in range(int(s[1])):
                                r = rd.next().split(); refs.append((int(r[0]), float(r[1]) * rep[0] + off[0], float(r[2]) * rep[1] + off[1]))
                            break
                    if flags & 0xF == 0 and len(refs) >= 3: surfs.append((mi, bool(flags & 0x10), bool(flags & 0x20), refs))
            elif t[0] == 'kids':
                m = parent_m @ Matrix.Translation(loc) @ rot.to_4x4()
                hidden = hidden_parent or name in skip_names or any(r.search(name) for r in skip_objects)
                if verts and surfs:
                    if hidden: count['skipped'] += 1
                    else:
                        o = build(name, [world @ AC_TO_FG @ m @ v for v in verts], surfs, mats, tex)
                        if o: parts.append({'o': o, 'names': set(names) | {name}, 'xmls': xmls, 'steps': []})
                for _ in range(int(t[1])):
                    kid = rd.next()
                    if kid is None: break
                    obj(kid, m, hidden, names + (name,))
                return
    obj(line, Matrix.Identity(4), False, tuple(names))

def build(name, verts, surfs, mats, tex):
    me = bpy.data.meshes.new(name); faces = []; uvs = []; slots = []; smooth = []
    for mi, sh, two, refs in surfs:
        faces.append([r[0] for r in refs]); uvs.append([(r[1], r[2]) for r in refs]); smooth.append(sh)
        slots.append(material(mats[min(mi, len(mats) - 1)], tex, two))
    me.from_pydata([tuple(v) for v in verts], [], faces)
    if len(me.polygons) != len(faces): return None  # degenerate faces dropped: skip the object rather than misassign UVs
    uv = me.uv_layers.new(); k = 0
    for p, fuv in zip(me.polygons, uvs):
        for li, (u, v) in zip(p.loop_indices, fuv): uv.data[li].uv = (u, v)
    uniq = list(dict.fromkeys(slots))
    for m in uniq: me.materials.append(m)
    for p, m, s in zip(me.polygons, slots, smooth): p.material_index = uniq.index(m); p.use_smooth = s
    try: me.set_sharp_from_angle(angle=math.radians(61))
    except AttributeError: pass
    o = bpy.data.objects.new(name, me); bpy.context.scene.collection.objects.link(o)
    count['objects'] += 1; count['tris'] += sum(len(f) - 2 for f in faces)
    return o

ANIM_PROPS = set(cfg.get('animProps', []))
GLTF = lambda v: [round(v.x, 5), round(v.z, 5), round(-v.y, 5)]  # FlightGear frame to glTF (Blender's y-up export)
def anim_step(a, root, w):
    t = a.findtext('type')
    if t not in ('rotate', 'translate'): return None
    pe = a.find('property')
    if pe is None: return None  # expressions are not supported
    prop = (pe.text or '').strip()
    if pe.get('alias'):  # <property alias="../../params/x"/> points at <params><x> in the same file
        prop = (root.findtext(re.sub(r'^(\.\./)*/?', '', pe.get('alias'))) or '').strip()
    prop = cfg.get('rename', {}).get(prop.lstrip('/'), prop)
    if prop.lstrip('/') not in ANIM_PROPS: return None
    num = lambda k: float(a.findtext(k)) if a.findtext(k) else None
    s = {'t': t[0], 'p': prop.lstrip('/')}
    tab = [[float(e.findtext('ind')), float(e.findtext('dep'))] for e in a.findall('interpolation/entry')]
    if tab: s['tab'] = tab
    else: s['f'] = num('factor') if num('factor') is not None else 1; s['o'] = num('offset-deg' if t == 'rotate' else 'offset-m') or 0
    unit = 'deg' if t == 'rotate' else 'm'
    for k in ('min', 'max'):
        if num(f'{k}-{unit}') is not None: s[k] = num(f'{k}-{unit}')
    ax, ce = a.find('axis'), a.find('center')
    g = lambda el, k: float((el.findtext(k) or '0').strip() or 0)
    if ax is not None and ax.find('x1-m') is not None:  # axis through two points; the first is the center
        p1 = w @ Vector((g(ax, 'x1-m'), g(ax, 'y1-m'), g(ax, 'z1-m'))); p2 = w @ Vector((g(ax, 'x2-m'), g(ax, 'y2-m'), g(ax, 'z2-m')))
        c, d = p1, p2 - p1
    else:
        c = w @ Vector((g(ce, 'x-m'), g(ce, 'y-m'), g(ce, 'z-m'))) if ce is not None else w @ Vector((0, 0, 0))
        d = w.to_3x3() @ Vector((g(ax, 'x'), g(ax, 'y'), g(ax, 'z'))) if ax is not None else Vector((0, 0, 1))
    s['a'] = GLTF(d.normalized())
    if t == 'rotate': s['c'] = GLTF(c)
    return s

xml_ids = [0]
def load_xml(path, world, depth=0, names=(), xmls=()):
    if path.endswith('.ac'): return load_ac(path, world, names, xmls)
    used.add(path); pl = ET.parse(path).getroot(); here = os.path.dirname(path)
    xml_ids[0] += 1; xid = xml_ids[0]; xmls = xmls + (xid,)
    w = world @ offsets_matrix(pl.find('offsets'))
    skip_names = frozenset(o.text.strip() for a in pl.findall('animation') if cfg.get('skipTextranslate') and a.findtext('type') == 'textranslate'
                           for o in a.findall('object-name') if o.text)
    ac = pl.findtext('path')
    if ac:
        p = resolve(ac.strip(), here)
        tp = pl.findtext('texture-path')
        if p and os.path.exists(p): load_ac(p, w, names, xmls, skip_names, resolve(tp.strip(), here) if tp else None)
    for m in pl.findall('model'):
        name, mp = (m.findtext('name') or '').strip(), (m.findtext('path') or '').strip()
        if depth == 0 and 'keepTop' in cfg and name not in cfg['keepTop']: continue
        if any(r.search(name) or r.search(mp) for r in skip_models): print('skip model', name or mp); continue
        p = resolve(mp, here)
        if not p or not os.path.exists(p): print('missing', mp); continue
        load_xml(p, w @ offsets_matrix(m.find('offsets')), depth + 1, names + ((name,) if name else ()), xmls)
    # This file's animations, in order, wrap the ones its sub-models already put on the same parts.
    # ponytail: within one file, listed order is taken as outermost first; SimGear nests an animation on a group above one
    # on its child whatever the order. Fine for the gauges and control surfaces; sort by depth if a model needs it.
    block = {}
    for a in pl.findall('animation'):
        st = anim_step(a, pl, w)
        if not st: continue
        for n in (o.text.strip() for o in a.findall('object-name') if o.text):
            for pt in parts:
                if xid in pt['xmls'] and n in pt['names']: block.setdefault(id(pt), (pt, []))[1].append(st)
    for pt, sts in block.values(): pt['steps'] = sts + pt['steps']

bpy.ops.wm.read_factory_settings(use_empty=True)
load_xml(os.path.join(ROOT, cfg['model']), Matrix.Identity(4))
print('objects', count['objects'], 'skipped', count['skipped'], 'triangles', count['tris'])
groups = {}
for pt in parts:
    if pt['steps']: groups.setdefault(json.dumps(pt['steps']), []).append(pt['o'])
for i, (steps, objs) in enumerate(groups.items()):
    if len(objs) > 1:
        with bpy.context.temp_override(active_object=objs[0], selected_editable_objects=objs, selected_objects=objs):
            bpy.ops.object.join()
    objs[0].name = f'anim{i}'; objs[0]['anim'] = steps
print('animated nodes', len(groups), 'parts', sum(1 for pt in parts if pt['steps']))
keep = [re.compile(r) for r in cfg.get('keepNodes', [])]
rest = [o for o in bpy.context.scene.objects if o.type == 'MESH' and 'anim' not in o and not any(r.search(o.name) for r in keep)]
print('kept as nodes:', sorted(o.name for o in bpy.context.scene.objects if o.type == 'MESH' and o not in rest))
if len(rest) > 1:
    with bpy.context.temp_override(active_object=rest[0], selected_editable_objects=rest, selected_objects=rest):
        bpy.ops.object.join()
if rest: rest[0].name = 'Airframe'
with open(OUT + '.sources.txt', 'w') as f: f.write('\n'.join(sorted(os.path.relpath(u, ROOT) for u in used)) + '\n')
bpy.ops.export_scene.gltf(filepath=OUT, export_format='GLB', export_yup=True, export_apply=False, export_extras=True)
