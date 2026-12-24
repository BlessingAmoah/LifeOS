import { Link, useLocation, useNavigate } from 'react-router-dom';
import LegalContents, { legalHeading } from '../components/LegalContents';
import './PrivacyPolicy.css';

const headings = {
  introduction: '1. Introduction',
  'information-we-collect': '2. Information We Collect',
  'information-use': '3. How We Use Your Information',
  'storage-and-security': '4. Data Storage and Security',
  'data-sharing': '5. Data Sharing and Disclosure',
  'rights-and-choices': '6. Your Rights and Choices',
  'data-retention': '7. Data Retention',
  'childrens-privacy': "8. Children's Privacy",
  'international-transfers': '9. International Data Transfers',
  'policy-changes': '10. Changes to This Privacy Policy',
  contact: '11. Contact Us',
};

const PrivacyPolicy = () => {
  const navigate = useNavigate();
  const { state } = useLocation();

  return (
    <div className="legal-page">
      <div className="legal-container">
        {state?.faqReturn === 'faq-how-often-is-data-backed-up' ? <Link to={`/faq#${state.faqReturn}`} className="back-button">
          Back to the FAQ question
        </Link> : <button onClick={() => navigate(-1)} className="back-button">
          ← Back
        </button>}
        <h1>Privacy Policy</h1>
        <p className="last-updated">Last Updated: <time dateTime="2026-12-22">December 22, 2026</time></p>
        <LegalContents headings={headings} />

        <section>
          {legalHeading(headings, 'introduction')}
          <p>
            LifeOS ("we," "our," or "us") is committed to protecting your privacy. This Privacy Policy explains how we collect, use, disclose, and safeguard your information when you use our personal dashboard application.
          </p>
        </section>

        <section>
          {legalHeading(headings, 'information-we-collect')}
          <h3>2.1 Personal Information</h3>
          <p>We collect information that you provide directly to us, including:</p>
          <ul>
            <li>Email address and password (for account creation and authentication)</li>
            <li>Profile information (name, avatar, location, timezone)</li>
            <li>Identity statements, core values, and vision boards</li>
            <li>Journal entries, habits, tasks, reviews, and health logs</li>
            <li>Financial data, career information, and other personal data you choose to store</li>
          </ul>

          <h3>2.2 Optional Gmail receipt discovery</h3>
          <p>Connecting Gmail grants read-only mailbox access, not just access to receipts.
            LifeOS searches for likely receipts and payment notices, including earlier inbox
            and archived messages, excluding Spam and Trash. Matching messages are processed
            to create review drafts, not posted expenses. In Finance → Receipts you can pause
            discovery or disconnect. Disconnecting does not remove existing drafts. Delete
            Gmail drafts separately; this does not remove transactions or change your email.</p>
          <h3>2.3 Automatically Collected Information</h3>
          <p>We may automatically collect certain information when you use our service:</p>
          <ul>
            <li>Device information (browser type, operating system)</li>
            <li>Usage data (pages visited, features used, time spent)</li>
            <li>IP address and location data</li>
          </ul>
        </section>

        <section>
          {legalHeading(headings, 'information-use')}
          <p>We use the information we collect to:</p>
          <ul>
            <li>Provide, maintain, and improve our services</li>
            <li>Authenticate your identity and manage your account</li>
            <li>Send you technical notices, updates, and support messages</li>
            <li>Respond to your comments, questions, and requests</li>
            <li>Monitor and analyze trends, usage, and activities</li>
            <li>Detect, prevent, and address technical issues</li>
          </ul>
        </section>

        <section>
          {legalHeading(headings, 'storage-and-security')}
          <h3>4.1 Data Storage</h3>
          <p>
            LifeOS uses Microsoft Azure infrastructure:
          </p>
          <ul>
            <li><strong>Database:</strong> Azure PostgreSQL Flexible Server with SSL encryption</li>
            <li><strong>Files:</strong> Azure Blob Storage with private containers and SAS tokens</li>
            <li><strong>Database backups:</strong> Azure PostgreSQL backups are configured for seven-day retention. This does not describe retention for uploaded files.</li>
          </ul>

          <h3>4.2 Security Measures</h3>
          <p>We implement appropriate technical and organizational measures to protect your data:</p>
          <ul>
            <li>Password hashing using bcrypt</li>
            <li>JWT-based authentication with secure tokens</li>
            <li>HTTPS encryption for all data transmission</li>
            <li>Firewall rules restricting database access</li>
            <li>Regular security updates and monitoring</li>
          </ul>
        </section>

        <section>
          {legalHeading(headings, 'data-sharing')}
          <p>We do not sell, trade, or rent your personal information to third parties. We may share your information only in the following circumstances:</p>
          <ul>
            <li><strong>Service Providers:</strong> Microsoft Azure for hosting and storage, email delivery providers, and Google when you connect Gmail.</li>
            <li><strong>Legal Requirements:</strong> When required by law or to protect our rights and safety</li>
            <li><strong>Business Transfers:</strong> In connection with a merger, acquisition, or sale of assets</li>
          </ul>
        </section>

        <section>
          {legalHeading(headings, 'rights-and-choices')}
          <p>You have the right to:</p>
          <ul>
            <li><strong>Access:</strong> Request access to your personal data</li>
            <li><strong>Correction:</strong> Update or correct your personal information through your account settings</li>
            <li><strong>Deletion:</strong> Request deletion of your account and associated data</li>
            <li><strong>Export:</strong> Use <Link to="/dashboard/profile?view=privacy">Profile → Data export</Link> to download a ZIP of selected Finance records. It is not a full LifeOS backup and does not include original uploads. Some reports also offer CSV or PDF export.</li>
            <li><strong>Opt-out:</strong> Unsubscribe from non-essential communications</li>
          </ul>
          <p>For other data access or export requests, or to request account deletion, use the <Link to="/contact">Contact page</Link>.</p>
        </section>

        <section>
          {legalHeading(headings, 'data-retention')}
          <p>
            We retain personal information while your account is active or as needed to provide the service.
            Account deletion is handled by request, not through a self-service setting. Contact support
            for the scope and timing of your request. Data removed from the live database may remain in
            existing database backups until those backups expire. Legal retention obligations may also apply.
          </p>
        </section>

        <section>
          {legalHeading(headings, 'childrens-privacy')}
          <p>
            Our service is not intended for children under the age of 13. We do not knowingly collect personal information 
            from children under 13. If you believe we have collected information from a child under 13, please contact us immediately.
          </p>
        </section>

        <section>
          {legalHeading(headings, 'international-transfers')}
          <p>
            Your information may be transferred to and processed in countries other than your country of residence. 
            These countries may have data protection laws that differ from those in your country. 
            By using our service, you consent to the transfer of your information to these countries.
          </p>
        </section>

        <section>
          {legalHeading(headings, 'policy-changes')}
          <p>
            We may update this Privacy Policy from time to time. We will notify you of any changes by posting the new 
            Privacy Policy on this page and updating the "Last Updated" date. You are advised to review this Privacy Policy 
            periodically for any changes.
          </p>
        </section>

        <section>
          {legalHeading(headings, 'contact')}
          <p>
            If you have any questions about this Privacy Policy, please contact us:
          </p>
          <ul>
            <li>Email: <a href="mailto:blessingamoah2@gmail.com">blessingamoah2@gmail.com</a></li>
            <li>Visit our <Link to="/contact">Contact page</Link> for more information</li>
          </ul>
        </section>
      </div>
    </div>
  );
};

export default PrivacyPolicy;
