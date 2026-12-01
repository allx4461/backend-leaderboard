import { createRoot } from 'react-dom/client';
import Admin from './Admin.jsx';
import Leaderboard from './Leaderboard.jsx';
import './styles.css';

const isAdminPage = /^\/admin\/?$/.test(window.location.pathname);

createRoot(document.getElementById('root')).render(
  isAdminPage ? <Admin /> : <Leaderboard />,
);
