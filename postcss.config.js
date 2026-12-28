// Tailwind v4 runs through PostCSS so the assistant-ui elements (which use
// Tailwind utilities) compile without changing vite.config.ts. Only the CSS
// imported by src/components/assistant-ui/assistant-ui.css is processed.
export default {
  plugins: {
    "@tailwindcss/postcss": {},
  },
};
