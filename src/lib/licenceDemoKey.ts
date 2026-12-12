// ⚠ DEMONSTRATION KEY: PUBLIC ON PURPOSE. NEVER USE IT FOR A REAL CLIENT.
//
// This key pair exists so the demo, the tests and a first try-out can make and
// check licence codes. Its private half is printed here, in a public repository,
// so anybody can sign a code with it.
//
// The real key is made in the back office (Réglages → Clé de signature), stays
// with the seller, and its public half is given to the shop program in
// hri-config.json ("licencePublicKeys"). As soon as that file names a key, the
// shop program stops trusting this demo key. While the demo key is trusted the
// shop program says so on its licence screen.
export const DEMO_PUBLIC_KEY = 'BBIm1rPXaXRRi8chDfXSL-qi3mrJNpNU0_1rVHE9myvTavvBM0rOcOfrNaTiV7EBkZVt48oTRFRp-FounoHyStg'

export const DEMO_PRIVATE_JWK: JsonWebKey = {
  kty: 'EC',
  crv: 'P-256',
  x: 'EibWs9dpdFGLxyEN9dIv6qLeask2k1TT_WtUcT2bK9M',
  y: 'avvBM0rOcOfrNaTiV7EBkZVt48oTRFRp-FounoHyStg',
  d: '7kLcb01CBKxiTb1EO_yehyWhM-sgGUBHuAamWW_0ZGg',
  ext: true,
  key_ops: ['sign'],
}
