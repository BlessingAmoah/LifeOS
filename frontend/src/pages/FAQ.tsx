import { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { usePublicFragment } from '../hooks/usePublicFragment';
import './FAQ.css';

const FAQ = () => {
  const navigate = useNavigate();
  usePublicFragment();
  const [query, setQuery] = useState('');
  const faqs = [
    {
      category: 'Getting started',
      questions: [
        {
          q: 'How do I create an account?',
          a: 'Click the "Get started" or "Sign up" button on the landing page. You\'ll need to provide your email address and create a password. After registration, you\'ll receive a verification code via email to complete the signup process.'
        },
        {
          q: 'Is LifeOS free to use?',
          a: 'Yes, LifeOS is currently free to use. We believe in making personal growth tools accessible to everyone.'
        },
        {
          q: 'Do I need to install anything?',
          a: 'No, LifeOS is a web-based application. You can access it from any device with a modern web browser. No installation required.'
        },
        {
          q: 'What browsers are supported?',
          a: 'LifeOS works best with modern browsers including Chrome, Firefox, Safari, and Edge. We recommend using the latest version of your preferred browser for the best experience.'
        }
      ]
    },
    {
      category: 'Features & usage',
      questions: [
        {
          q: 'What can I track in LifeOS?',
          a: 'LifeOS allows you to track multiple aspects of your life including: identity and vision, journal entries, daily habits, tasks, health logs, financial data, career goals, spiritual growth, books you\'re reading, immigration status, and more. It\'s designed to be your comprehensive personal operating system.'
        },
        {
          q: 'How do I set up my identity and vision?',
          a: 'Open Identity to define your values, identity statement, life pillars, and principles. Use the year and quarter views to set themes and guide your day-to-day actions.'
        },
        {
          q: 'Can I export my data?',
          a: 'Sign in and go to Settings → Data export → Download Finance data. The ZIP contains selected Finance records, not a full LifeOS backup or your original uploaded files. Some reports also offer CSV or PDF exports. For other data requests, use the Contact page.'
        },
        {
          q: 'How does habit tracking work?',
          a: 'Create habits with a name, category, and frequency (daily or weekly). Log your habit completion status each day using the calendar view or list view. LifeOS helps you build consistency.'
        },
        {
          q: 'How can I manage tasks?',
          a: 'LifeOS helps you organize tasks into manageable periods. You can create tasks, assign them to these periods, track progress, and reflect on your achievements. This approach helps break down long-term goals into manageable daily actions.'
        }
      ]
    },
    {
      category: 'Privacy & security',
      questions: [
        {
          q: 'Is my data secure?',
          a: 'Yes, your data is stored securely on Microsoft Azure infrastructure with encryption at rest and in transit. We use industry-standard security practices including password hashing, JWT authentication, and SSL encryption. Your data is private and accessible only to you.'
        },
        {
          q: 'Where is my data stored?',
          a: 'Your data is stored on Microsoft Azure cloud infrastructure. The database uses Azure PostgreSQL Flexible Server, and files are stored in Azure Blob Storage. All data is encrypted and backed up automatically.'
        },
        {
          q: 'Can I delete my account?',
          a: 'Use the Contact page to request account deletion. There is no self-service deletion setting. Contact support for the scope and timing of your request.'
        },
        {
          q: 'Do you sell my data?',
          a: 'No, we do not sell, trade, or rent your personal information to third parties. Your data is yours, and we\'re committed to keeping it private and secure.'
        }
      ]
    },
    {
      category: 'Technical',
      questions: [
        {
          q: 'What if I forget my password?',
          a: 'Use the "Forgot password?" link on the login page. You\'ll receive a verification code via email to reset your password securely.'
        },
        {
          q: 'Can I use LifeOS on mobile devices?',
          a: 'Yes, LifeOS is responsive and works on mobile devices, tablets, and desktops. While we\'re continuously improving mobile experience, the full feature set is available across all devices.'
        },
        {
          q: 'How often is data backed up?',
          a: 'Azure PostgreSQL database backups are configured for seven-day retention. This does not describe retention for uploaded files.'
        },
        {
          q: 'What happens if the service is down?',
          a: 'LifeOS may be temporarily unavailable during maintenance or service disruptions. You can periodically export selected Finance records for your own reference.'
        }
      ]
    },
    {
      category: 'Support',
      questions: [
        {
          q: 'How can I get help?',
          a: 'You can contact us via email at blessingamoah2@gmail.com or visit our Contact page. We typically respond within 24-48 hours. For security concerns, please include "SECURITY" in the subject line.'
        },
        {
          q: 'Can I request new features?',
          a: 'Absolutely! We love hearing from users about features they\'d like to see. Send us your ideas through the Contact page, and we\'ll consider them for future updates.'
        },
        {
          q: 'How do I report a bug?',
          a: 'Please contact us through the Contact page with details about the issue you\'re experiencing, including what you were doing when it occurred and any error messages you saw. This helps us fix issues quickly.'
        }
      ]
    }
  ];

  const terms = query.toLowerCase().trim().split(/\s+/).filter(Boolean);
  const results = terms.length ? faqs.map(({ category, questions }) => ({
    category,
    questions: questions.filter(({ q, a }) => {
      const searchable = `${category} ${q} ${a}`.toLowerCase();
      return terms.every(term => searchable.includes(term));
    }),
  })).filter(({ questions }) => questions.length) : faqs;
  const resultCount = results.reduce((count, { questions }) => count + questions.length, 0);

  return (
    <div className="faq-page">
      <div className="faq-container">
        <button onClick={() => navigate(-1)} className="back-button">
          ← Back
        </button>
        <h1>Frequently asked questions</h1>
        <p className="faq-intro">
          Find answers to common questions about LifeOS. Can't find what you're looking for? 
          <Link to="/contact"> Contact us</Link> and we'll be happy to help!
        </p>

        <div className="faq-search">
          <label htmlFor="faq-search">Search FAQ</label>
          <input id="faq-search" type="search" value={query} onChange={event => setQuery(event.target.value)} />
          <p role="status">{terms.length > 0 && (resultCount
            ? `${resultCount} ${resultCount === 1 ? 'answer' : 'answers'} found.`
            : 'No answers found. Try a different topic or keyword.')}</p>
        </div>
        {results.map(({ category, questions }) => (
          <section key={category} className="faq-category">
            <h2>{category}</h2>
            <div className="faq-list">
              {questions.map(faq => {
                const id = `faq-${faq.q.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/-$/, '')}`;
                return (
                <details key={faq.q} className="faq-item">
                  <summary className="faq-question" id={id}>{faq.q}</summary>
                  <p className="faq-answer">{faq.a}</p>
                  {id === 'faq-how-often-is-data-backed-up' && <Link className="faq-reference"
                    to="/privacy-policy#data-retention" state={{ faqReturn: id }}>Read the data retention policy</Link>}
                  <a className="faq-reference" href={`#${id}`}>Link to this question</a>
                </details>
              ); })}
            </div>
          </section>
        ))}

        <div className="faq-footer">
          <p>Still have questions?</p>
          <Link to="/contact" className="btn btn-primary">
            Contact us
          </Link>
        </div>
      </div>
    </div>
  );
};

export default FAQ;
