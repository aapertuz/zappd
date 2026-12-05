from __future__ import annotations

import json
import sys
from itertools import combinations
from pathlib import Path

import numpy as np
import pytest
from OCP.BRepBuilderAPI import BRepBuilderAPI_MakeVertex
from OCP.BRepExtrema import BRepExtrema_DistShapeShape
from OCP.TopAbs import TopAbs_FACE, TopAbs_SOLID
from OCP.TopExp import TopExp_Explorer
from OCP.gp import gp_Pnt

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from cad_pose import node_transform, place_shape
from catalog_ingestor import read_and_validate_step
from catalog_specs import CATALOG_SPECS
from geometry_pipeline import interference_volume_mm3, shape_bounds_mm
from iris02_terminals import terminal_map, terminal_world_mm

FIXTURES = Path(__file__).resolve().parents[1] / 'fixtures'


def intended_contact(shape, point):
    explorer = TopExp_Explorer(shape, TopAbs_FACE)
    matches = []
    while explorer.More():
        face = explorer.Current()
        low, high = shape_bounds_mm(face)
        if np.linalg.norm((np.array(low)+high)/2-point) < 1e-5 and max(np.subtract(high,low)) < 1:
            matches.append(face)
        explorer.Next()
    assert len(matches) == 1, f'Expected one metal pin end face at {point}, found {len(matches)}'
    return matches[0]


@pytest.mark.parametrize('name', ['nano','yaw','pitch'])
def test_each_conductor_reaches_its_labeled_contact_without_overlap(name):
    spec = CATALOG_SPECS['robotic_eye_v2']
    nodes = {n['id']:n for n in spec['nodes']}
    wire = nodes['comp_iris2_wire_'+name]
    shape = place_shape(read_and_validate_step(FIXTURES/wire['stepFixtureName'])[0], wire)
    explorer = TopExp_Explorer(shape,TopAbs_SOLID)
    solids = []
    while explorer.More():
        solids.append(explorer.Current())
        explorer.Next()
    assert len(solids) == 3
    metadata = json.loads(wire['specifications']['conductorTerminals'])
    for conductor, solid, record in zip(terminal_map(name), solids, metadata):
        assert record['net'] == conductor.net
        for side, terminal in [('from', conductor.start), ('to', conductor.end)]:
            assert record[side]['pin'] == terminal.pin
            assert record[side]['componentId'] == terminal.component_id
            point = terminal_world_mm(terminal,nodes)
            assert BRepExtrema_DistShapeShape(BRepBuilderAPI_MakeVertex(gp_Pnt(*point)).Vertex(),solid).Value() < 1e-5
            if terminal.component_id.endswith(('nano','distribution')):
                local_shape = read_and_validate_step(FIXTURES/nodes[terminal.component_id]['stepFixtureName'])[0]
                contact = intended_contact(local_shape, np.array(terminal.local_cad_mm))
                placed = place_shape(contact,nodes[terminal.component_id])
                assert BRepExtrema_DistShapeShape(solid,placed).Value() < 1e-5
    for a,b in combinations(solids,2):
        assert interference_volume_mm3(a,b) < 1e-6


def test_official_pinout_usb_orientation_and_old_floating_endpoint_regression():
    contacts = terminal_map('nano')
    assert [(c.start.pin,c.net,c.start.local_cad_mm) for c in contacts] == [
        ('GND','GND',(-11.33,-7.7,1.75)),
        ('D9','YAW_D9',(8.99,-7.7,1.75)),
        ('D10','PITCH_D10',(11.53,-7.7,1.75)),
    ]
    nano = read_and_validate_step(FIXTURES/'robotic_eye_v2/nano.step')[0]
    old_bundle_endpoint = BRepBuilderAPI_MakeVertex(gp_Pnt(-2,7.62,10.05)).Vertex()
    assert BRepExtrema_DistShapeShape(old_bundle_endpoint,nano).Value() > 8
    for c in contacts:
        face = intended_contact(nano,np.array(c.start.local_cad_mm))
        assert BRepExtrema_DistShapeShape(old_bundle_endpoint,face).Value() > 8


def test_worker_rejects_a_route_detached_from_its_labeled_terminal(tmp_path):
    import copy
    from cable_router import route_harness_for_node

    spec = copy.deepcopy(CATALOG_SPECS['robotic_eye_v2'])
    node = next(n for n in spec['nodes'] if n['id'] == 'comp_iris2_wire_nano')
    records = json.loads(node['specifications']['conductorTerminals'])
    records[0]['routeWorldCadMm'][0][2] += 8.3
    node['specifications']['conductorTerminals'] = json.dumps(records)
    with pytest.raises(RuntimeError, match='does not end on its declared terminal'):
        route_harness_for_node(node, spec, tmp_path)


def test_worker_rejects_crossing_conductors_with_valid_terminals(tmp_path):
    import copy
    from cable_router import route_harness_for_node

    spec = copy.deepcopy(CATALOG_SPECS['robotic_eye_v2'])
    node = next(n for n in spec['nodes'] if n['id'] == 'comp_iris2_wire_nano')
    records = json.loads(node['specifications']['conductorTerminals'])
    route = records[1]['routeWorldCadMm']
    records[1]['routeWorldCadMm'] = [route[0], *records[0]['routeWorldCadMm'][1:-1], route[-1]]
    node['specifications']['conductorTerminals'] = json.dumps(records)
    node.pop('expectedStepSha256')
    with pytest.raises(RuntimeError, match='overlapping conductors'):
        route_harness_for_node(node, spec, tmp_path)
    assert not (tmp_path / node['stepFixtureName']).exists()
