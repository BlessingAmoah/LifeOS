import { Link } from 'react-router-dom';
import './Footer.css';

const Footer = ({ compact = false }: { compact?: boolean }) => {
  const supportLinks = <>
    <Link to="/privacy-policy">Privacy policy</Link>
    <Link to="/terms-of-service">Terms of service</Link>
    <Link to="/faq">FAQ</Link>
    <Link to="/contact">Contact</Link>
  </>;

  if (compact) return (
    <footer className="footer-compact">
      <nav aria-label="Help and legal" className="footer-compact-links">{supportLinks}</nav>
    </footer>
  );

  return (
    <footer className="footer">
      <div className="footer-container">
        <div className="footer-section">
          <h3><strong>LifeOS</strong></h3>
          <p>Your personal operating system for intentional living</p>
        </div>

        <div className="footer-section">
          <h4>Features</h4>
          <ul>
            <li>Identity-based goal setting</li>
            <li>Sprint-based workflow</li>
            <li>Reflection-driven design</li>
            <li>Secure & private</li>
          </ul>
        </div>

        <div className="footer-section">
          <h4>Quick links</h4>
          <ul>
            <li><Link to="/">Home</Link></li>
            <li><Link to="/login">Sign in</Link></li>
            <li><Link to="/register">Get started</Link></li>
          </ul>
        </div>

        <div className="footer-section">
          <h4>Legal & support</h4>
          <ul>
            <li><Link to="/privacy-policy">Privacy policy</Link></li>
            <li><Link to="/terms-of-service">Terms of service</Link></li>
            <li><Link to="/faq">FAQ</Link></li>
            <li><Link to="/contact">Contact</Link></li>
          </ul>
        </div>
      </div>

      <div className="footer-bottom">
        <p>&copy; {new Date().getFullYear()} LifeOS. All rights reserved.</p>
        <div className="footer-links">
          <Link to="/privacy-policy">Privacy policy</Link>
          <span> | </span>
          <Link to="/terms-of-service">Terms of service</Link>
          <span> | </span>
          <Link to="/faq">FAQ</Link>
          <span> | </span>
          <Link to="/contact">Contact</Link>
        </div>
        <p>Your data is secure and private. Hosted on Azure.</p>
      </div>
    </footer>
  );
};

export default Footer;
