/** @type {import('tailwindcss').Config} */
export default {
  content: [
    "./index.html",
    "./src/**/*.{js,ts,jsx,tsx}",
  ],
  darkMode: 'class',
  theme: {
    extend: {
      fontFamily: {
        sans: ['"Plus Jakarta Sans"', '-apple-system', 'BlinkMacSystemFont', '"Segoe UI"', 'Roboto', 'sans-serif'],
        mono: ['"JetBrains Mono"', 'ui-monospace', 'SFMono-Regular', 'Menlo', 'Monaco', 'Consolas', 'monospace'],
      },
      colors: {
        fintech: {
          bg: 'var(--bg-main)',
          sidebar: 'var(--bg-sidebar)',
          card: 'var(--bg-card)',
          cardMuted: 'var(--bg-card-muted)',
          text: 'var(--text-primary)',
          muted: 'var(--text-secondary)',
          accent: 'var(--accent-primary)',
          accentHover: 'var(--accent-hover)',
          border: 'var(--border-color)',
          success: 'var(--color-success)',
          warning: 'var(--color-warning)',
          danger: 'var(--color-danger)',
        }
      },
      fontSize: {
        xs: ['0.8125rem', { lineHeight: '1.2rem' }],
      },
      borderRadius: {
        'fintech': '12px',
        'fintech-lg': '14px',
        'fintech-sm': '8px',
      },
      boxShadow: {
        'fintech-sm': 'var(--shadow-card)',
        'fintech': '0 4px 12px rgba(15, 23, 42, 0.07)',
        'fintech-lg': '0 16px 40px rgba(15, 23, 42, 0.16)',
      }
    },
  },
  plugins: [],
}
