from __future__ import annotations

import copy
import json
import sys
import xml.etree.ElementTree as ET
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from catalog_specs import CATALOG_SPECS
from validation_checks import electrical_failures

DESIGN = Path(__file__).resolve().parents[1] / 'kicad_boards/iris02'


def test_controller_and_servo_nets_share_ground_and_isolate_usb_positive():
    circuit = json.loads((DESIGN / 'circuit.json').read_text())
    connectors = {connector['reference']: connector['nets'] for connector in circuit['connectors']}
    pins = circuit['pinAssignments']
    assert connectors['J2'] == ['GND', 'YAW_D9', 'PITCH_D10']
    assert connectors['J1'] == ['GND', 'SERVO_4V8', None]
    assert pins['comp_iris2_nano']['5V'] == 'USB_ONLY'
    assert pins['comp_iris2_nano']['VIN'] is None
    for axis, ref, control in [('yaw','J3','D9'), ('pitch','J4','D10')]:
        servo = pins['comp_iris2_'+axis+'_servo']
        assert servo['ground'] == pins['comp_iris2_nano']['GND'] == connectors[ref][0]
        assert servo['positive'] == connectors['J1'][1] == connectors[ref][1]
        assert servo['signal'] == pins['comp_iris2_nano'][control] == connectors[ref][2]
    assert 'USB_ONLY' not in {net for nets in connectors.values() for net in nets}
    netlist = ET.parse(DESIGN/'iris02_distribution.net')
    actual = {net.attrib['name'].removeprefix('/'): {(node.attrib['ref'], node.attrib['pin']) for node in net.findall('node')} for net in netlist.findall('nets/net')}
    for net in ['GND', 'SERVO_4V8', 'YAW_D9', 'PITCH_D10']:
        assert actual[net] == {(ref,str(pin)) for ref,nets in connectors.items() for pin,name in enumerate(nets,1) if name == net}
    for report in ['drc.json','erc.json']:
        data=json.loads((DESIGN/report).read_text())
        assert not data.get('violations', [])
        assert all(not sheet['violations'] for sheet in data.get('sheets', []))
        assert not data.get('unconnected_items',[])


def test_unknown_hardware_specs_prevent_electrical_verification():
    spec = CATALOG_SPECS['robotic_eye_v2']
    failures = electrical_failures(spec['nodes'],spec['relationships'])
    assert len(failures) == 4
    assert any('stall current' in failure for failure in failures)
    assert any('current capacity' in failure for failure in failures)
    assert any('signal thresholds' in failure for failure in failures)
    assert not any('missing ports' in failure for failure in failures)
    for rel in spec['relationships']:
        if rel['connectionType'] == 'electrical_bus':
            damaged=copy.deepcopy(rel)
            damaged['toPortId']='port_does_not_exist'
            assert any('missing ports' in failure for failure in electrical_failures(spec['nodes'],[damaged]))
