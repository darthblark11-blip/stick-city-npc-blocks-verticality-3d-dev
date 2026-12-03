import { createRoot } from 'react-dom/client';
import App from './App.tsx';
// index.css is built separately (build.sh, Tailwind CLI) into app.css.

createRoot(document.getElementById('root')!).render(<App />);
