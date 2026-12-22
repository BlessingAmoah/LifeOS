import { Link } from 'react-router-dom';
import Footer from '../components/Footer';
import './Landing.css';

const Landing = () => (
  <div className="landing">
    <main className="landing-content">
      <header className="landing-hero">
        <p className="landing-brand">LifeOS</p>
        <h1>See what needs your attention today</h1>
        <p>Plan your tasks, track payments, and keep important dates in one place.</p>
        <div className="landing-buttons">
          <Link to="/register" className="landing-action landing-action-primary">Get started</Link>
          <Link to="/login" className="landing-action">Sign in</Link>
        </div>
        <p className="landing-note">Start with one task. No bank statement or mailbox connection is required.</p>
      </header>

      <section className="landing-example" aria-labelledby="sample-day-heading">
        <span className="landing-example-label">EXAMPLE</span>
        <h2 id="sample-day-heading">Your day at a glance</h2>
        <dl>
          <div><dt>Task</dt><dd>Send the weekly update</dd></div>
          <div><dt>Payment</dt><dd>Internet bill due Friday</dd></div>
          <div><dt>Appointment</dt><dd>Document appointment at 2:30 p.m.</dd></div>
        </dl>
      </section>
    </main>
    <Footer compact />
  </div>
);

export default Landing;
