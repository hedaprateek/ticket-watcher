/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{ts,tsx}'],
  theme: {
    extend: {
      colors: {
        rail: {
          900: '#0F1C2E', 800: '#1B2A4A', 700: '#243860',
          500: '#2E5FA3', 400: '#4A7EC7', 300: '#7AAEE8',
          100: '#D6E4F7', 50:  '#EEF4FD',
        }
      },
      fontFamily: { sans: ['Inter', 'system-ui', 'sans-serif'] }
    }
  },
  plugins: []
};
