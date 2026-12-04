from __future__ import annotations

import json
import subprocess
from pathlib import Path
from uuid import NAMESPACE_URL, uuid5

from build_cots_library import KICAD, center_step, load_cots_specs, load_pinned_footprints
from iris02_terminals import generate_harness
from catalog_ingestor import read_and_validate_step, read_step_digest
from geometry_pipeline import shape_bounds_mm

ROOT = Path(__file__).resolve().parents[2]
FIXTURES = Path(__file__).with_name('fixtures') / 'robotic_eye_v2'
DESIGN = Path(__file__).with_name('kicad_boards') / 'iris02'
CATALOG = ROOT / 'src/shared/domain/catalog/assemblies/robotic_eye_v2.json'
NANO_URL = 'https://raw.githubusercontent.com/FreeCAD/FreeCAD-library/2be7a39a67d06c91b245f0489187e57bbc7f40ba/Computing/SingleBoardComputers/Arduino/Arduino%20Nano%20Rev3/Nano-Rev3_0.step'
NANO_SHA = '233e6040c4067e5555a36c9d4006c7b23378829868e69d5e339683c035b9bb45'


def uid(value: str) -> str:
    return str(uuid5(NAMESPACE_URL, 'zappd/iris02/' + value))


def write_board(circuit: dict) -> Path:
    models, _, _ = load_cots_specs()
    model = models['pin_1x03']
    load_pinned_footprints([model])
    model_path = '${KIPRJMOD}/../../../data/cots_library/kicad_3d/' + model.step_path
    lines = ['(kicad_pcb (version 20260206) (generator "zappd")',
             '(general (thickness 1.6)) (paper "A4")',
             '(layers (0 "F.Cu" signal) (31 "B.Cu" signal) (37 "F.SilkS" user) (39 "F.Mask" user) (38 "B.Mask" user) (44 "Edge.Cuts" user))',
             '(setup (pad_to_mask_clearance 0))',
             '(gr_rect (start 84 90) (end 116 110) (stroke (width 0.05) (type default)) (fill none) (layer "Edge.Cuts"))']
    nets = ['GND', 'SERVO_4V8', 'YAW_D9', 'PITCH_D10']
    for i, net in enumerate(nets, 1):
        lines.append(f'(net {i} "{net}")')
    for connector in circuit['connectors']:
        ref, x = connector['reference'], connector['xMm']
        lines.append(f'(footprint "Zappd:Header_1x03" (layer "F.Cu") (at {x} 97.46) (attr through_hole) (property "Reference" "{ref}" (at 0 -2) (layer "F.SilkS") (effects (font (size 1 1) (thickness 0.15)))))')
        lines[-1] = lines[-1][:-1]
        for pin, net in enumerate(connector['nets'], 1):
            net_field = f'(net {nets.index(net)+1} "{net}")' if net else ''
            lines.append(f'(pad "{pin}" thru_hole circle (at 0 {(pin-1)*2.54}) (size 1.7 1.7) (drill 1) (layers "*.Cu" "*.Mask") {net_field})')
        lines.append(f'(model "{model_path}" (offset (xyz 0 0 0)) (scale (xyz 1 1 1)) (rotate (xyz 0 0 0))))')
    routes = [
        ('GND', 'F.Cu', [(88,97.46),(112,97.46)]),
        ('SERVO_4V8', 'B.Cu', [(88,100),(86,100),(86,108),(114,108),(114,100),(112,100)]),
        ('SERVO_4V8', 'B.Cu', [(104,100),(102,100),(102,108)]),
        ('YAW_D9', 'F.Cu', [(96,100),(100,100),(100,102.54),(104,102.54)]),
        ('PITCH_D10', 'F.Cu', [(96,102.54),(96,105),(112,105),(112,102.54)]),
    ]
    for net, layer, points in routes:
        for a, b in zip(points, points[1:]):
            lines.append(f'(segment (start {a[0]} {a[1]}) (end {b[0]} {b[1]}) (width 0.5) (layer "{layer}") (net {nets.index(net)+1}))')
    lines.append(')')
    path = DESIGN / 'iris02_distribution.kicad_pcb'
    path.write_text('\n'.join(lines)+'\n')
    return path


def write_schematic(circuit: dict) -> None:
    symbol = '''(symbol "Zappd:Connector3" (pin_names (offset 0)) (in_bom yes) (on_board yes)
      (property "Reference" "J" (at 0 5.08 0) (effects (font (size 1.27 1.27))))
      (property "Value" "Connector3" (at 0 -5.08 0) (effects (font (size 1.27 1.27))))
      (symbol "Connector3_0_1" (rectangle (start 0 3.81) (end 2.54 -3.81) (stroke (width 0.254) (type default)) (fill (type background))))
      (symbol "Connector3_1_1"
        (pin passive line (at -5.08 2.54 0) (length 5.08) (name "1" (effects (font (size 1.27 1.27)))) (number "1" (effects (font (size 1.27 1.27)))))
        (pin passive line (at -5.08 0 0) (length 5.08) (name "2" (effects (font (size 1.27 1.27)))) (number "2" (effects (font (size 1.27 1.27)))))
        (pin passive line (at -5.08 -2.54 0) (length 5.08) (name "3" (effects (font (size 1.27 1.27)))) (number "3" (effects (font (size 1.27 1.27)))))))'''
    root = uid('schematic')
    lines = [f'(kicad_sch (version 20250114) (generator "eeschema") (uuid "{root}") (paper "A4") (lib_symbols {symbol})']
    for i, connector in enumerate(circuit['connectors']):
        ref, x, y = connector['reference'], 60+i*50, 70
        lines.append(f'(symbol (lib_id "Zappd:Connector3") (at {x} {y} 0) (unit 1) (in_bom yes) (on_board yes) (dnp no) (uuid "{uid(ref)}") (property "Reference" "{ref}" (at {x+3} {y-6} 0) (effects (font (size 1.27 1.27)))) (property "Value" "{connector["label"]}" (at {x} {y+7} 0) (effects (font (size 1 1)))) (instances (project "iris02_distribution" (path "/{root}" (reference "{ref}") (unit 1)))))')
        for pin, net in enumerate(connector['nets'], 1):
            py = y+(pin-2)*2.54
            if net:
                lines.append(f'(label "{net}" (at {x-5.08} {py} 0) (effects (font (size 1.27 1.27)) (justify left bottom)) (uuid "{uid(ref+str(pin))}"))')
            else:
                lines.append(f'(no_connect (at {x-5.08} {py}) (uuid "{uid(ref+str(pin))}"))')
    lines.append(')')
    (DESIGN/'iris02_distribution.kicad_sch').write_text('\n'.join(lines)+'\n')


def port(name: str, label: str, position: list, colors: list, bus: str = 'pwm_signal', role: str = 'bidirectional') -> dict:
    return dict(portId='port_'+name, label=label, connectorType='Prototype soldered lead / 2.54 mm header; verify JR mating', busKind=bus, localPositionMeters=position, exitDirection=[0,1,0], wireColorsHex=colors, role=role)


def component(spec: dict, suffix: str, name: str, origin: str, source: str, license_id: str, filename: str, position: list, color: str) -> dict:
    node = dict(id='comp_iris2_'+suffix, parentId=spec['rootNodeId'], name=name, level='component', depth=1, category='pcb', colorHex=color, dimensionsMm=[1,1,1], restPositionMeters=position, explodeDirection=[-1,1,-1], explodeDistanceMeters=0.035, specifications={}, geometry=dict(kind='available',role='solid'), sourceUrl=source, stepFixtureName='robotic_eye_v2/'+filename, origin=origin, spdxLicense=license_id, sourceName=name, materialHint='fr4_pcb')
    spec['nodes'].append(node)
    return node


def main() -> None:
    DESIGN.mkdir(exist_ok=True)
    circuit = json.loads((DESIGN/'circuit.json').read_text())
    pcb = write_board(circuit)
    write_schematic(circuit)
    subprocess.run((*KICAD,'pcb','drc','--format','json','--exit-code-violations','--severity-error','--output',str(DESIGN/'drc.json'),str(pcb)),check=True)
    sch = DESIGN/'iris02_distribution.kicad_sch'
    subprocess.run(('uvx','--from','kicode==10.99.0.dev20261106','kicad-cli','sch','erc','--format','json','--exit-code-violations','--severity-error','--output',str(DESIGN/'erc.json'),str(sch)),check=True)
    subprocess.run(('uvx','--from','kicode==10.99.0.dev20261106','kicad-cli','sch','export','netlist','--format','kicadxml','--output',str(DESIGN/'iris02_distribution.net'),str(sch)),check=True)
    raw = DESIGN/'distribution.step'
    subprocess.run((*KICAD,'pcb','export','step','--subst-models','--include-pads','--include-tracks','--user-origin','100x100mm','--output',str(raw),str(pcb)),check=True)
    center_step(raw,FIXTURES/'distribution.step',min_colors=1)
    read_step_digest(FIXTURES/'nano-upstream.step',NANO_SHA)
    center_step(FIXTURES/'nano-upstream.step',FIXTURES/'nano.step',min_colors=0)
    spec=json.loads(CATALOG.read_text())
    spec['nodes']=[n for n in spec['nodes'] if not n['id'].startswith(('comp_iris2_nano','comp_iris2_distribution','comp_iris2_wire_'))]
    spec['relationships']=[r for r in spec['relationships'] if not r['id'].startswith('rel_iris2_elec_')]
    spec['assemblySteps']=[s for s in spec['assemblySteps'] if s['order']<=5]
    nano=component(spec,'nano','Classic Nano Rev3 community CAD','open_step_catalog',NANO_URL,'CC-BY-3.0','nano.step',[0,0.01425,-0.032],'#267b8c')
    board=component(spec,'distribution','Zappd IRIS-02 servo distribution prototype','kicad_pcb_step','kicad://zappd/iris02/distribution','CC-BY-SA-4.0','distribution.step',[-0.038,0.01077,0.028],'#247052')
    nano['specifications']={'electricalVerificationFailure':'Nano D9/D10 logic compatibility with actual SG90 signal thresholds is unknown; community CAD pin locations require physical confirmation.','power':'USB only; leave +5V, 3V3 and VIN disconnected from servo rail.'}
    board['specifications']={'electricalVerificationFailure':'External current-limited nominal 4.8 V source required; current capacity, fuse, wire gauge and connector ratings are not established.','mounting':'Insulating adhesive supports on base; retention and standoff dimensions require bench verification.'}
    nano['ports']=[port('control','D9 yaw / D10 pitch / GND',[0.003063333333,0.00175,0.0077],['#222428','#e5c158','#3b82f6'],'pwm_signal','source')]
    board['ports']=[port('nano','J2: GND / D9 / D10',[-0.004,0.00577,0],['#222428','#e5c158','#3b82f6']),port('yaw','J3: GND / SERVO_4V8 / D9',[0.004,0.00577,0],['#222428','#cc2929','#e5c158'],'pwm_signal','source'),port('pitch','J4: GND / SERVO_4V8 / D10',[0.012,0.00577,0],['#222428','#cc2929','#3b82f6'],'pwm_signal','source'),port('inlet','J1: GND / SERVO_4V8 / NC',[-0.012,0.00577,0],['#222428','#cc2929'],'dc_power','sink')]
    for axis in ('yaw','pitch'):
        servo=next(n for n in spec['nodes'] if n['id']=='comp_iris2_'+axis+'_servo')
        servo['ports']=[port('servo','JR functional order GND / V+ / signal; confirm actual plug',([0.008,0.013,0] if axis=='yaw' else [0,0,-0.014]),['#222428','#cc2929','#e5c158' if axis=='yaw' else '#3b82f6'],'pwm_signal','sink')]
        servo['specifications']['electricalVerificationFailure']='SG90 nominal 4.8 V only documented; stall current, supply tolerance, signal thresholds, pulse limits and actual JR contact order require verification.'
        servo['ports'][0]['exitDirection'] = [0,0,-1]
        servo['specifications']['leadTermination'] = 'Inspection lead termination near servo envelope; actual lead exit and free lead length require physical confirmation.'
    for node in (nano,board):
        shape,digest,faces=read_and_validate_step(FIXTURES/Path(node['stepFixtureName']).name)
        low,high=shape_bounds_mm(shape)
        node['dimensionsMm']=[high[a]-low[a] for a in (0,2,1)]
        node['expectedStepSha256']=digest
        node['specifications']['brepFaces']=faces
        spec['relationships'].append(dict(id='rel_iris2_elec_mount_'+node['id'],fromComponentId=node['id'],toComponentId='comp_iris2_base',connectionType='assembly_mount',howConnected='Insulate and secure on base; prototype adhesive retention pending hardware fit.',whyConnected='Keep controller and distribution clear of the moving eye.'))
    links=[('nano',nano,'port_control',board,'port_nano'),('yaw',board,'port_yaw',next(n for n in spec['nodes'] if n['id']=='comp_iris2_yaw_servo'),'port_servo'),('pitch',board,'port_pitch',next(n for n in spec['nodes'] if n['id']=='comp_iris2_pitch_servo'),'port_servo')]
    for name,a,ap,b,bp in links:
        rid='rel_iris2_elec_'+name
        spec['relationships'].append(dict(id=rid,fromComponentId=a['id'],toComponentId=b['id'],fromPortId=ap,toPortId=bp,connectionType='electrical_bus',howConnected=circuit['harnesses'][name],whyConnected='Common GND; servo positive isolated from USB/Nano +5V.',wireBundleDiameterMm=2.7))
        waypoints = {'yaw':[[-0.04,0.025,0.028],[-0.04,0.0348,-0.024],[0.0135,0.0348,-0.024]],'pitch':[[-0.026,0.025,0.04],[0.08,0.025,0.04],[0.08,0.0725,-0.025],[0.0545,0.0725,-0.025]]}
        if name in waypoints:
            spec['relationships'][-1]['routingWaypointsMeters'] = waypoints[name]
            spec['relationships'][-1]['routingStyle'] = 'filleted_polyline'
        wire=component(spec,'wire_'+name,name.title()+' three-conductor harness','procedural_harness','harness://zappd/robotic_eye_v2/'+name,'CC0-1.0','wire_'+name+'.step',[0,0,0],'#cc2929')
        wire['category']='wiring'
        wire['materialHint']='insulated_wire'
        wire['specifications']={'relationshipId':rid,'engineeringStatus':'Routing proposal; bend, slack, gauge and moving clearances untested.'}
        spec['relationships'].append(dict(id='rel_iris2_elec_retain_'+name,fromComponentId=wire['id'],toComponentId=board['id'],connectionType='assembly_mount',howConnected='Secure with insulating strain relief adjacent to distribution header; physical retention untested.',whyConnected='Keep leads clear of moving hardware.'))
        wire.update(generate_harness(name, wire, spec, FIXTURES/('wire_'+name+'.step')))
    added=[n['id'] for n in spec['nodes'] if n is nano or n is board or n['category']=='wiring']
    spec['assemblySteps'].append(dict(id='step_iris_6',order=6,title='Install controller, distribution and harnesses with power off',summary='USB powers Nano only. J1 requires an external current-limited nominal 4.8 V bench source. Confirm actual JR contact order, shared ground and positive isolation before connecting. Verify signal thresholds, pulse limits and current draw before enabling motion.',componentIds=added,relationshipIds=[r['id'] for r in spec['relationships'] if r['id'].startswith('rel_iris2_elec_')]))
    CATALOG.write_text(json.dumps(spec,indent=2)+'\n')
    raw.unlink()
    pcb.with_suffix('.kicad_prl').unlink(missing_ok=True)
    subprocess.run(('pnpm','exec','prettier','--write',str(CATALOG),str(DESIGN/'drc.json'),str(DESIGN/'erc.json')),cwd=ROOT,check=True)


if __name__=='__main__':
    main()
