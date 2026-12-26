/** @type {import('tailwindcss').Config} */
export default {
  content: [
    "./index.html",
    "./src/**/*.{js,ts,jsx,tsx}",
  ],
  theme: {
    extend: {
      borderRadius: {lg:'12px',xl:'18px','2xl':'24px'},
      fontFamily: {sans:['Poppins','system-ui','sans-serif']},
      colors: {
        darkNavy: '#091712',
        darkNavySurface: '#10231D',
        primaryGreen: '#75E9A4',
        cardBorder: '#2B433A',
        amberCTA: '#FFCA72',
        dangerRed: '#FF9292',
        textPrimary: '#F3FAF6',
        textSecondary: '#A8BEB4'
      }
    },
  },
  plugins: [],
}
