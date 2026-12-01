"""Finite flame footprint on supported mesh adjacency (an uncalibrated closure).

Redistributes an existing heat-return budget, never adds energy or connections
between separate objects. This is flame-to-surface heating, not solid conduction.
"""
import numpy as np
from scipy.sparse import coo_matrix, diags
from scipy.sparse.csgraph import dijkstra


def surface_graph(surface, allow_corners=False):
    p, n = surface['position'], surface['normal']
    i, j = surface['edges'].T
    distance = np.linalg.norm(p[i]-p[j], axis=1)
    valid = (surface['owner'][i] == surface['owner'][j])
    if not allow_corners:valid &= np.sum(n[i]*n[j], axis=1) >= .5
    i, j, distance = i[valid], j[valid], np.maximum(distance[valid], 1e-8)
    return coo_matrix((np.r_[distance,distance], (np.r_[i,j],np.r_[j,i])), shape=(len(p),len(p))).tocsr()


def footprint(surface, radius, allow_corners=False):
    if not np.isfinite(radius) or radius <= 0:
        raise ValueError('Positive finite footprint radius required')
    graph = surface_graph(surface,allow_corners)
    area = surface['area']; normals = surface['normal']
    rows, cols, values = [], [], []
    for source in range(len(area)):
        distance = dijkstra(graph, indices=source, limit=radius, directed=False)
        eligible=np.isfinite(distance)
        if not allow_corners:eligible &= normals @ normals[source] >= .5
        ids = np.flatnonzero(eligible)
        weights = area[ids] * np.exp(-.5*(distance[ids]/(radius/2))**2)
        weights /= weights.sum()
        rows.extend(ids); cols.extend([source]*len(ids)); values.extend(weights)
    return coo_matrix((values,(rows,cols)),shape=graph.shape).tocsr()


def replace_local_return(heat, surface, fraction, radius, contact_share=0., contact_radius=.12):
    if fraction < 0 or np.any(heat.diagonal() < fraction-1e-10):
        raise ValueError('Local heat budget missing from baseline matrix')
    if not np.isfinite(contact_share) or not 0<=contact_share<=1:raise ValueError('Contact share must be in [0,1]')
    local=footprint(surface,radius)
    if contact_share:
        # A bounded flame-contact envelope follows existing mesh connections
        # around corners. This is a hypothesis, not conduction through a solid
        # or a replacement for CFD. No nearest-neighbor gap bridging is added.
        local=(1-contact_share)*local+contact_share*footprint(surface,contact_radius,allow_corners=True)
    result = heat-diags(np.full(heat.shape[0],fraction)) + fraction*local
    result.eliminate_zeros()
    if np.min(result.data) < -1e-10:
        raise ValueError('Negative heat transfer')
    np.testing.assert_allclose(result.sum(axis=0),heat.sum(axis=0),atol=1e-12)
    return result.tocsr()


def seat_pilot(surface, eligible, position, radius):
    candidates = np.flatnonzero(eligible)
    if not len(candidates):
        raise ValueError('No supported seat for pilot')
    seed = candidates[np.argmin(np.linalg.norm(surface['position'][candidates]-position,axis=1))]
    graph = surface_graph(surface).multiply(eligible[:,None]).multiply(eligible[None,:]).tocsr()
    graph.eliminate_zeros()
    return eligible & (dijkstra(graph,indices=seed,limit=radius,directed=False) <= radius)
