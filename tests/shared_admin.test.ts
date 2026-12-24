// One back office for several programs (docs/super-admin.md): the seller's shared back office signs HRI's codes and its
// list of stopped licences. The texts below were made by that back office's own signing code, with a key drawn for this
// test and thrown away. They must read here with nothing changed, and nothing it signs for another program may.
import { describe, expect, it } from 'vitest'
import { PARTS, readLicence, readStatusList, stoppedBy, wrongDevice } from '../src/lib/licence'

const KEY = 'BI28l8n5KKQjeRKfKLFeNKX3az-7eYC2IwmuMR96kNMjB1IM9EJAdaWiWiPbgb4pUjTN0pPLaQxM9XkDV-8zXr4'
const YEARLY = 'HRI1.eyJ2IjoxLCJpZCI6IkwtMDA0MiIsImNsaWVudCI6IsOJcGljZXJpZSBBdGxhcyIsImtpbmQiOiJ5ZWFybHkiLCJpc3N1ZWQiOiIyMDI2LTEyLTIzIiwidW50aWwiOiIyMDI3LTEyLTIyIiwiZ3JhY2UiOjcsInRpbGxzIjozLCJtb2R1bGVzIjpbImNyZWRpdCIsInN0b2NrIiwicHVyY2hhc2VzIiwiY2hhcmdlcyIsInN0YWZmIiwicmVwb3J0cyIsImJhY2t1cCJdLCJkZXZpY2UiOiJBQkNELUVGR0giLCJzZXJ2aWNlX3VudGlsIjpudWxsfQ.j3HuVFMeCZC1LAHhF9bgaSzP2L4C_ptEBBM_KTfiOjnPBFbGMBOUzyGTi_AqnxSK8ncLdixwb2ztI2SiqHf4eQ'
const LIFETIME = 'HRI1.eyJ2IjoxLCJpZCI6IkwtMDA0MyIsImNsaWVudCI6IsOJcGljZXJpZSBBdGxhcyIsImtpbmQiOiJsaWZldGltZSIsImlzc3VlZCI6IjIwMjYtMTItMjMiLCJ1bnRpbCI6bnVsbCwiZ3JhY2UiOjcsInRpbGxzIjoxLCJtb2R1bGVzIjpbImNyZWRpdCIsInN0b2NrIl0sImRldmljZSI6bnVsbCwic2VydmljZV91bnRpbCI6IjIwMjctMTItMjIifQ.YQSHrkFOKNwC9HfzIjwliIFDyTSim2wrzI4KM-PoOKEedzig4pUwWCbvyKcrx366ZWcudC1Hg5iiBfz4lvgAMQ'
const STOPPED = 'HRI1S.eyJ2IjoxLCJzZXJpYWwiOjQsImlzc3VlZCI6IjIwMjYtMTItMjNUMTA6MDA6MDAuMDAwWiIsInN0b3BwZWQiOlt7ImlkIjoiTC0wMDQyIiwicmVhc29uIjoiaW1wYXnDqSJ9XX0.cSu9hJ0eomVa07EODi6n0_PqGKfxZltIuguwY-DK9hbb-c3WUpjgKo3Rvnx-531efQBJUxvBzUAZ3B5yzmY8NA'
const FOR_ANOTHER = 'OTHER1.eyJ2IjoxLCJpZCI6IkwtMDA0MiIsImNsaWVudCI6IsOJcGljZXJpZSBBdGxhcyIsImtpbmQiOiJ5ZWFybHkiLCJpc3N1ZWQiOiIyMDI2LTEyLTIzIiwidW50aWwiOiIyMDI3LTEyLTIyIiwiZ3JhY2UiOjcsInRpbGxzIjozLCJtb2R1bGVzIjpbInRhYmxlcyJdLCJkZXZpY2UiOiJBQkNELUVGR0giLCJzZXJ2aWNlX3VudGlsIjpudWxsfQ.XWL3PHh3FcgD8oF3Wgg-HP9Roaxs2jrw4jXOcf0XtbVWhj45SVLiJ85u_AMS9bsfegNGw0j_coI1C1kjbbjftw'

describe('codes and lists from the shared back office', () => {
  it('reads a subscription for one computer, with every part of HRI', async () => {
    const r = await readLicence(YEARLY, [KEY])
    if (!r.ok) throw new Error(r.reason)
    expect(r.licence).toMatchObject({ v: 1, id: 'L-0042', client: 'Épicerie Atlas', kind: 'yearly', until: '2027-12-22', grace: 7, tills: 3 })
    expect(r.licence.modules).toEqual([...PARTS])
    expect(wrongDevice(r.licence, 'abcd efgh')).toBe(false)
    expect(wrongDevice(r.licence, 'ZZZZ-9999')).toBe(true)
  })

  it('reads a lifetime licence with the parts bought and its year of service', async () => {
    const r = await readLicence(LIFETIME, [KEY])
    if (!r.ok) throw new Error(r.reason)
    expect(r.licence).toMatchObject({ kind: 'lifetime', until: null, device: null, modules: ['credit', 'stock'], service_until: '2027-12-22' })
  })

  it('reads the list of stopped licences', async () => {
    const r = await readStatusList(STOPPED, [KEY])
    if (!r.ok) throw new Error(r.reason)
    expect(r.list.serial).toBe(4)
    expect(stoppedBy(r.list, 'L-0042')).toEqual({ id: 'L-0042', reason: 'impayé' })
    expect(stoppedBy(r.list, 'L-0043')).toBeNull()
  })

  it('refuses a code made for another program, a list given as a code, and any other key', async () => {
    expect((await readLicence(FOR_ANOTHER, [KEY])).ok).toBe(false)
    expect((await readLicence(FOR_ANOTHER.replace('OTHER1', 'HRI1'), [KEY]))).toEqual({ ok: false, reason: 'signature' })
    expect((await readLicence(STOPPED, [KEY])).ok).toBe(false)
    expect(await readLicence(YEARLY, [`${KEY.slice(0, -4)}AAAA`])).toEqual({ ok: false, reason: 'signature' })
  })
})
