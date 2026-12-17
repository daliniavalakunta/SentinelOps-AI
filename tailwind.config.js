/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{js,ts,jsx,tsx}'],
  theme: {
    extend: {
      colors: {
        'so-bg': '#0b1220',
        'so-panel': '#111a2c',
        'so-panel2': '#16203a',
        'so-border': '#23304d',
        'so-text': '#e6ecf7',
        'so-muted': '#8fa1c0',
        'so-accent': '#38bdf8',
        'so-blue': '#3b82f6',
        'so-violet': '#8b7cf6',
        'so-green': '#34d399',
        'so-amber': '#fbbf24',
        'so-red': '#f87171',
      },
      fontFamily: {
        sans: ['Inter', 'system-ui', '-apple-system', 'Segoe UI', 'sans-serif'],
        mono: ['"JetBrains Mono"', 'ui-monospace', 'SFMono-Regular', 'Menlo', 'monospace'],
      },
    },
  },
  plugins: [],
};
