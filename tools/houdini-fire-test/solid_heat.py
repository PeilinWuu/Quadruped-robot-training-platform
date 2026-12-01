"""Conservative backward-Euler column heat transfer, with nonlinear radiation.

Layer masses remain in SolidModel. The optional mass/volume geometry law changes
only thermal path lengths, never deletes char, fuel or enthalpy. It is not a
mechanical collapse, melt-flow or FDS implementation.
"""
import numpy as np

SIGMA = 5.670374419e-8


def tridiagonal(diagonal, off, rhs):
    """Vectorized Thomas solve; last axis is the thermal column."""
    d, b = diagonal.copy(), rhs.copy()
    for i in range(1, d.shape[-1]):
        multiplier = off[..., i-1] / d[..., i-1]
        d[..., i] -= multiplier * off[..., i-1]
        b[..., i] -= multiplier * b[..., i-1]
    x = b / d
    for i in range(d.shape[-1]-2, -1, -1):
        x[..., i] = (b[..., i]-off[..., i]*x[..., i+1])/d[..., i]
    return x


def advance(temperature, capacity, conductance, dt, ambient, incoming,
            convection, back_convection, emissivity, present, lateral,
            back_incoming=0., back_emissivity=0.):
    """Solve boundary fluxes at the new temperature; return actual fluxes.

Newton residual tolerance is expressed in K after dividing by local heat
capacity. No artificial capacity is added to present cells.
"""
    cap = np.where(present[..., None], capacity, 1.)
    if np.any(cap <= 0):
        raise ValueError('Implicit heat needs positive retained layer capacity')
    g = conductance * present[..., None]
    theta0 = temperature-ambient
    diagonal = cap.copy()
    diagonal[..., :-1] += dt*g
    diagonal[..., 1:] += dt*g
    diagonal[..., 0] += dt*convection*present
    diagonal[..., -1] += dt*back_convection*present
    off = -dt*g
    rhs = cap*theta0
    rhs[..., 0] += dt*(incoming+lateral)*present
    rhs[..., -1] += dt*back_incoming*present
    theta = theta0.copy()
    for _ in range(30):
        rad = emissivity*SIGMA*((ambient+theta[..., 0])**4-ambient**4)*present
        back_rad = back_emissivity*SIGMA*((ambient+theta[..., -1])**4-ambient**4)*present
        residual = diagonal*theta-rhs
        residual[..., :-1] += off*theta[..., 1:]
        residual[..., 1:] += off*theta[..., :-1]
        residual[..., 0] += dt*rad
        residual[..., -1] += dt*back_rad
        jac = diagonal.copy()
        jac[..., 0] += dt*4*emissivity*SIGMA*(ambient+theta[..., 0])**3*present
        jac[..., -1] += dt*4*back_emissivity*SIGMA*(ambient+theta[..., -1])**3*present
        correction = tridiagonal(jac, off, residual)
        theta -= correction
        if np.max(np.abs(correction)) < 1e-9:
            break
    else:
        raise ValueError('Implicit radiation did not converge; reduce timestep')
    temp = ambient+theta
    top_conv = convection*theta[..., 0]
    top_rad = emissivity*SIGMA*(temp[..., 0]**4-ambient**4)
    back = back_convection*theta[..., -1]+back_emissivity*SIGMA*(temp[..., -1]**4-ambient**4)
    return capacity*theta, top_conv, top_rad, back
