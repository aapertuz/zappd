from __future__ import annotations

import json
from dataclasses import dataclass
from pathlib import Path

import numpy as np
from cable_router import route_harness_for_node
from cad_pose import world_rest_to_cad_mm


@dataclass(frozen=True)
class Terminal:
    component_id: str
    pin: str
    local_cad_mm: tuple[float, float, float]


@dataclass(frozen=True)
class Conductor:
    net: str
    color: str
    start: Terminal
    end: Terminal


NANO_CONTACTS = {'GND': (-11.33, -7.7, 1.75), 'D9': (8.99, -7.7, 1.75), 'D10': (11.53, -7.7, 1.75)}


def terminal_map(name: str) -> tuple[Conductor, ...]:
    nets = ('GND', 'YAW_D9', 'PITCH_D10') if name == 'nano' else ('GND', 'SERVO_4V8', 'YAW_D9' if name == 'yaw' else 'PITCH_D10')
    colors = ('#222428', '#e5c158', '#3b82f6') if name == 'nano' else ('#222428', '#cc2929', '#e5c158' if name == 'yaw' else '#3b82f6')
    ref, x = {'nano': ('J2', -4), 'yaw': ('J3', 4), 'pitch': ('J4', 12)}[name]
    result = []
    for i, (net, color) in enumerate(zip(nets, colors)):
        board = Terminal('comp_iris2_distribution', f'{ref}.{i+1}', (x, 2.54-i*2.54, 5.77))
        if name == 'nano':
            label = ('GND', 'D9', 'D10')[i]
            start, end = Terminal('comp_iris2_nano', label, NANO_CONTACTS[label]), board
        else:
            exit_point = (8, 0, 13) if name == 'yaw' else (0, 14, 0)
            start, end = board, Terminal('comp_iris2_'+name+'_servo', ('ground', 'positive', 'signal')[i], (exit_point[0]+(i-1)*1.2, exit_point[1], exit_point[2]))
        result.append(Conductor(net, color, start, end))
    return tuple(result)


def terminal_world_mm(terminal: Terminal, nodes: dict) -> np.ndarray:
    from cad_pose import node_transform
    from OCP.gp import gp_Pnt

    point = gp_Pnt(*terminal.local_cad_mm).Transformed(node_transform(nodes[terminal.component_id]))
    return np.array([point.X(), point.Y(), point.Z()])


def generate_harness(name: str, node: dict, spec: dict, fixture: Path) -> dict:
    nodes = {n['id']: n for n in spec['nodes']}
    metadata = []
    for i, conductor in enumerate(terminal_map(name)):
        start, end = (terminal_world_mm(t, nodes) for t in (conductor.start, conductor.end))
        if name == 'nano':
            height = 40+i*3
            points = [start, np.array([start[0], start[1], 25+i*1.5]), np.array([start[0], 50+i*2, 25+i*1.5]), np.array([start[0], 50+i*2, height]), np.array([-48-i*1.3, 50+i*2, height]), np.array([-48-i*1.3, end[1], height]), np.array([end[0], end[1], height]), end]
        else:
            relationship = next(r for r in spec['relationships'] if r['id'] == 'rel_iris2_elec_'+name)
            waypoints = [np.array(world_rest_to_cad_mm(p)) + np.array([(i-1)*1.3,-(i-1)*1.3,(i-1)*1.3]) for p in relationship['routingWaypointsMeters']]
            points = [start, start+np.array([0,0,3]), np.array([start[0]+(i-1)*2.6, start[1], 25+(i-1)*2.6]), *waypoints, end]
        metadata.append({'net': conductor.net, 'color': conductor.color, 'routeWorldCadMm': [p.tolist() for p in points], 'from': {'componentId': conductor.start.component_id, 'pin': conductor.start.pin, 'localCadMm': list(conductor.start.local_cad_mm)}, 'to': {'componentId': conductor.end.component_id, 'pin': conductor.end.pin, 'localCadMm': list(conductor.end.local_cad_mm)}})
    node['specifications']['conductorTerminals'] = json.dumps(metadata, separators=(',', ':'))
    routing_node = {key: value for key, value in node.items() if key != 'expectedStepSha256'}
    resolved = route_harness_for_node(routing_node, spec, fixture.parent.parent)
    return {key: resolved[key] for key in ('restPositionMeters', 'dimensionsMm')} | {'stepFixtureName': 'robotic_eye_v2/'+fixture.name, 'expectedStepSha256': resolved['sha256']}
