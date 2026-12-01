"""Independent energy, equilibrium and retained-residue checks."""
import unittest
import numpy as np
from bench_thermal import config, sample
from solid_model import SolidModel
from solid_heat import advance, tridiagonal


class ImplicitHeatTests(unittest.TestCase):
    def test_two_sided_boundary_mirror_and_energy(self):
        t=np.full((1,1,8),293.15);cap=np.ones_like(t)*900;g=np.ones((1,1,7))*160;mask=np.ones((1,1),bool)
        a,ac,ar,ab=advance(t,cap,g,.1,293.15,30000.,10.,10.,.9,mask,0.,5000.,.9)
        b,*_=advance(t,cap,g,.1,293.15,5000.,10.,10.,.9,mask,0.,30000.,.9)
        np.testing.assert_allclose(a,b[...,::-1],atol=1e-8)
        self.assertAlmostEqual(float(a.sum()),float(((35000-ac-ar-ab)*.1).sum()),places=7)

    def test_batched_tridiagonal_matches_dense_system(self):
        d=np.array([[4.,5.,6.],[3.,4.,5.]])
        o=np.array([[-1.,-2.],[-.2,-.5]])
        b=np.array([[1.,3.,5.],[2.,4.,8.]])
        expected=np.stack([np.linalg.solve(np.diag(di)+np.diag(oi,1)+np.diag(oi,-1),bi) for di,oi,bi in zip(d,o,b)])
        np.testing.assert_allclose(tridiagonal(d,o,b),expected,rtol=1e-13)

    def test_closed_column_conserves_heat_and_approaches_equilibrium(self):
        t=np.array([[[900.,300.,400.]]]);cap=np.array([[[3.,7.,11.]]])
        g=np.array([[[100.,100.]]]);mask=np.ones((1,1),bool)
        e0=float((cap*(t-293.15)).sum())
        mean=float((t*cap).sum()/cap.sum())
        for _ in range(20):
            energy,*_=advance(t,cap,g,1.,293.15,0.,0.,0.,0.,mask,0.)
            t=293.15+energy/cap
        self.assertAlmostEqual(float(energy.sum()),e0,places=8)
        np.testing.assert_allclose(t,mean,atol=1e-6)

    def test_nonlinear_boundary_energy_and_large_step_positivity(self):
        t=np.array([[[1200.,500.]]]);cap=np.array([[[1.,100.]]])
        g=np.array([[[500.]]]);mask=np.ones((1,1),bool);dt=.5
        e0=float((cap*(t-293.15)).sum())
        e,conv,rad,back=advance(t,cap,g,dt,293.15,45000.,10.,10.,.9,mask,0.)
        self.assertAlmostEqual(float(e.sum())-e0,float((45000-conv-rad-back).sum())*dt,places=7)
        self.assertGreaterEqual(float(e.min()),0.)

    def test_contraction_retains_char_barrier_mass_and_energy(self):
        c=config('barrier_foam');c.update(heatIntegration='implicit',thermalGeometry='mass-volume')
        m=SolidModel(c,sample());inert=m.inert.copy();start=m.thickness().copy()
        for _ in range(800):m.step(.025,pilot_flux=45000.,heat_feedback=0.)
        np.testing.assert_array_equal(m.inert,inert)
        np.testing.assert_allclose(m.thickness()[...,1],start[...,1])
        self.assertLess(float(m.thickness()[0,0,0]),float(start[0,0,0]))
        self.assertGreater(float(m.char.sum()),0.)
        self.assertAlmostEqual(float(m.char[0,0,0]),float((m.initial-m.wood)[0,0,0]*m.p['charYield'][0]),places=12)
        self.assertLess(abs(m.summary()['massErrorKg']),1e-10)
        self.assertLess(m.maxEnergyError,1e-6)

    def test_ambient_without_igniter_remains_unburned(self):
        c=config();c.update(heatIntegration='implicit',thermalGeometry='mass-volume')
        m=SolidModel(c,sample())
        for _ in range(200):m.step(.05,pilot_flux=0.,heat_feedback=0.)
        np.testing.assert_allclose(m.T,c['ambientK'],atol=1e-10)
        self.assertFalse(m.burning.any());self.assertEqual(float(m.hrr.sum()),0.)


if __name__=='__main__':unittest.main()
