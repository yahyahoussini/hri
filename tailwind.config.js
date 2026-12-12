/** The look follows brandhub.ma: deep blue on white, black ink, lavender tints, rounded cards. */
export default {
  content: ['./index.html', './src/**/*.{ts,tsx}', './backoffice/index.html', './backoffice/src/**/*.{ts,tsx}'],
  theme: {
    extend: {
      colors: {
        brand: { DEFAULT: '#1A1BBF', dark: '#141599', accent: '#3A6BFF', tint: '#EEF0FF', lav: '#BFBFED' },
        ink: '#0A0A0A',
        body: '#4B4B4B',
        mute: '#767676',
        panel: '#F4F4F4',
        line: '#E2E2E2',
        ok: { DEFAULT: '#067647', tint: '#E7F6EE' },
        warn: { DEFAULT: '#B54708', tint: '#FEF3E2' },
        bad: { DEFAULT: '#B42318', tint: '#FDECEA' },
      },
      fontFamily: {
        sans: ['"DM Sans Variable"', '"Alexandria Variable"', 'system-ui', 'sans-serif'],
        ar: ['"Alexandria Variable"', '"DM Sans Variable"', 'system-ui', 'sans-serif'],
      },
      borderRadius: { card: '14px', btn: '10px' },
      boxShadow: {
        card: '0 1px 2px rgba(10,10,10,.04), 0 8px 24px -12px rgba(26,27,191,.12)',
        pop: '0 24px 60px -20px rgba(10,10,10,.35)',
      },
    },
  },
  plugins: [],
}
