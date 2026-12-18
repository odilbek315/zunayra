/** @type {import('tailwindcss').Config} */
const c = (n) => `hsl(var(--${n}) / <alpha-value>)`;
export default {
  darkMode: 'class',
  content: ['./index.html', './src/**/*.{ts,tsx}'],
  theme: {
    extend: {
      colors: {
        border: c('border'),
        background: c('background'),
        foreground: c('foreground'),
        muted: c('muted'),
        'muted-foreground': c('muted-foreground'),
        card: c('card'),
        primary: c('primary'),
        'primary-foreground': c('primary-foreground'),
        destructive: c('destructive'),
        success: c('success'),
        warning: c('warning'),
        info: c('info'),
        ring: c('ring'),
      },
      fontFamily: {
        sans: ['Inter', 'system-ui', '-apple-system', 'Segoe UI', 'sans-serif'],
        display: ['"Plus Jakarta Sans"', 'Inter', 'system-ui', 'sans-serif'],
      },
      borderRadius: { glass: 'var(--radius-glass)', control: 'var(--radius-control)' },
      boxShadow: {
        glass: 'var(--shadow-glass)',
        'glass-lg': 'var(--shadow-glass-lg)',
      },
      backdropBlur: { glass: 'var(--blur-glass)', 'glass-strong': 'var(--blur-glass-strong)' },
    },
  },
  plugins: [],
};
