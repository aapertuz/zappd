import sys
from pathlib import Path

import pytest
from OCP.BRepPrimAPI import BRepPrimAPI_MakeBox
from OCP.gp import gp_Pnt

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import poppy_interference


@pytest.mark.parametrize('offset, status, volume', [(0.5, 'intersection', 0.5), (1, 'contact_or_below_threshold', 0), (2, 'contact_or_below_threshold', 0)])
def test_exact_overlap_contact_and_separation(offset, status, volume):
    first = BRepPrimAPI_MakeBox(1, 1, 1).Shape()
    second = BRepPrimAPI_MakeBox(gp_Pnt(offset, 0, 0), 1, 1, 1).Shape()
    result = poppy_interference.exact_pair(first, second, ['a', 'b'], 0.001)
    assert result['status'] == status
    assert result['volumeMm3'] == pytest.approx(volume)
    assert result['componentIds'] == ['a', 'b']


def test_failed_boolean_is_never_clear(monkeypatch):
    class FailedCommon:
        def SetArguments(self, arguments):
            pass

        def SetTools(self, tools):
            pass

        def SetUseOBB(self, enabled):
            pass

        def Build(self):
            pass

        def IsDone(self):
            return False

    monkeypatch.setattr(poppy_interference, 'BRepAlgoAPI_Common', FailedCommon)
    shape = BRepPrimAPI_MakeBox(1, 1, 1).Shape()
    result = poppy_interference.exact_pair(shape, shape, ['a', 'b'], 0.001)
    assert result['status'] == 'failed'
    assert result['volumeMm3'] is None
    assert result['error'] == 'OCCT common did not complete'


def test_broad_phase_keeps_surface_and_rejected_cad_exclusions_explicit(monkeypatch, tmp_path):
    shape = BRepPrimAPI_MakeBox(1, 1, 1).Shape()
    monkeypatch.setattr(poppy_interference, 'resolve_component_step', lambda node, cache: dict(shape=shape, sha256='fixture-digest'))
    nodes = [dict(id='root', geometry=dict(kind='assembly'))]
    for identifier, offset in [('a', 0), ('b', 10)]:
        nodes.append(dict(id=identifier, geometry=dict(kind='available', role='solid'), stepFixtureName=f'{identifier}.step', restPositionMeters=[offset, 0, 0]))
    nodes.extend([dict(id='surface', geometry=dict(kind='available', role='surface')), dict(id='head', geometry=dict(kind='unavailable', reason='invalid topology'))])
    report = poppy_interference.analyze(dict(nodes=nodes), tmp_path)
    assert report['solidCount'] == 2
    assert report['possiblePairCount'] == 1
    assert report['candidatePairCount'] == 0
    assert report['pairs'] == []
    assert report['status'] == 'partial'
    assert [item['componentId'] for item in report['excludedComponents']] == ['surface', 'head']
    assert [item['componentId'] for item in report['sourceComponents']] == ['a', 'b']


def test_pair_deadline_is_unresolved_not_clear(monkeypatch, tmp_path):
    shape = BRepPrimAPI_MakeBox(1, 1, 1).Shape()
    monkeypatch.setattr(poppy_interference, 'resolve_component_step', lambda node, cache: dict(shape=shape, sha256='fixture-digest'))
    nodes = [dict(id=identifier, geometry=dict(kind='available', role='solid'), stepFixtureName=f'{identifier}.step', restPositionMeters=[0, 0, 0]) for identifier in ['a', 'b']]
    report = poppy_interference.analyze(dict(nodes=nodes), tmp_path, timeout_seconds=0.001)
    assert report['candidatePairCount'] == 1
    assert report['unresolvedPairCount'] == 1
    assert report['intersectionCount'] == 0
    assert report['pairs'][0]['status'] == 'timeout'
    assert report['pairs'][0]['volumeMm3'] is None


def test_isolated_pair_returns_measured_overlap(monkeypatch, tmp_path):
    if 'fork' not in poppy_interference.multiprocessing.get_all_start_methods():
        pytest.skip('In-memory CAD fixture requires fork; spawn uses verified disk fixtures')
    shape = BRepPrimAPI_MakeBox(1, 1, 1).Shape()
    monkeypatch.setattr(poppy_interference, 'resolve_component_step', lambda node, cache: dict(shape=shape, sha256='fixture-digest'))
    nodes = [dict(id=identifier, geometry=dict(kind='available', role='solid'), stepFixtureName=f'{identifier}.step', restPositionMeters=[0, 0, 0]) for identifier in ['a', 'b']]
    report = poppy_interference.analyze(dict(nodes=nodes), tmp_path, timeout_seconds=3)
    assert report['unresolvedPairCount'] == 0
    assert report['intersectionCount'] == 1
    assert report['pairs'][0]['volumeMm3'] == pytest.approx(1)


def test_rotated_placement_checks_world_geometry_and_invalidates_cached_pairs(monkeypatch, tmp_path):
    if 'fork' not in poppy_interference.multiprocessing.get_all_start_methods():
        pytest.skip('In-memory CAD fixture requires fork; spawn uses verified disk fixtures')
    shapes = {
        'board': BRepPrimAPI_MakeBox(gp_Pnt(-5, -1, -1), 10, 2, 2).Shape(),
        'shell': BRepPrimAPI_MakeBox(gp_Pnt(-1, -1, -1), 2, 2, 2).Shape(),
    }
    monkeypatch.setattr(
        poppy_interference, 'resolve_component_step',
        lambda node, cache: dict(shape=shapes[node['id']], sha256=node['id']),
    )
    board, shell = (
        dict(id=identifier, origin='open_step_catalog', geometry=dict(kind='available', role='solid'),
             stepFixtureName=f'{identifier}.step', restPositionMeters=position)
        for identifier, position in [('board', [0, 0, 0]), ('shell', [0, 0.004, 0])]
    )
    spec = dict(nodes=[board, shell])
    unrotated = poppy_interference.analyze(spec, tmp_path)
    assert unrotated['candidatePairCount'] == 0

    board['restRotationDeg'] = [0, 0, 90]
    rotated = poppy_interference.analyze(spec, tmp_path, previous_report=unrotated)
    assert rotated['sourceComponents'][0]['restRotationDeg'] == [0, 0, 90]
    assert rotated['intersectionCount'] == 1
    assert rotated['pairs'][0]['volumeMm3'] == pytest.approx(8)

    shell['restPositionMeters'] = [0.004, 0, 0]
    board['restRotationDeg'] = [0, 0, 0]
    intersecting = poppy_interference.analyze(spec, tmp_path)
    board['restRotationDeg'] = [0, 45, 0]
    separated = poppy_interference.analyze(spec, tmp_path, previous_report=intersecting)
    assert separated['candidatePairCount'] == 1
    assert separated['pairs'][0]['volumeMm3'] == 0
