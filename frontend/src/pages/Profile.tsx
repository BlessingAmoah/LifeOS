import { useState, useEffect, useRef } from 'react';
import { useNavigate } from 'react-router-dom';
import { useUrlView } from '../hooks/useUrlView';
import { useQuery, useMutation, useQueryClient, type UseMutationResult } from '@tanstack/react-query';
import { useForm } from 'react-hook-form';
import api from '../services/api';
import { useAuthStore } from '../context/AuthContext';
import { profileInitials } from '../utils/profileInitials';
import VerificationModal from '../components/VerificationModal';
import PasswordResetModal from '../components/PasswordResetModal';
import ErrorMessage from '../components/ErrorMessage';
import { useConfirmDraftDiscard, useDraftNavigationWarning } from '../components/DraftNavigationGuard';
import AuthDialog from '../components/AuthDialog';
import RecordDialog from '../components/RecordDialog';
import FinanceDataExport from '../components/FinanceDataExport';
import WorkspacePreferences from '../components/WorkspacePreferences';
import { authRequestError } from '../utils/authForm';
import './Profile.css';

interface ProfileData {
  fullName?: string | null;
  full_name?: string | null;
  preferredName?: string | null;
  preferred_name?: string | null;
  email: string;
  location: string | null;
  timezone: string | null;
  phoneNumbers?: string[];
  phone_numbers?: string[];
  profileImageUrl?: string | null;
  profile_image_url?: string | null;
}

const profileViews = [
  { id: 'account', label: 'Account' },
  { id: 'contact', label: 'Contact' },
  { id: 'avatar', label: 'Picture' },
  { id: 'workspace', label: 'Workspace' },
  { id: 'password', label: 'Password' },
  { id: 'privacy', label: 'Data export' },
] as const;
type ProfileView = typeof profileViews[number]['id'];
const settingsIndex: { label: string; view: ProfileView; keywords: string; target?: string }[] = [
  { label: 'Appearance', view: 'workspace', target: 'workspace-appearance', keywords: 'dark mode light theme device color' },
  { label: 'Workspace spacing', view: 'workspace', target: 'workspace-spacing', keywords: 'density compact comfortable' },
  { label: 'Hide financial balances on Home', view: 'workspace', target: 'workspace-balances', keywords: 'privacy money' },
  { label: 'Recover unsaved Journal drafts', view: 'workspace', target: 'workspace-drafts', keywords: 'draft recovery restore' },
  { label: 'Account', view: 'account', keywords: 'sign in email change time zone location name' },
  { label: 'Contact', view: 'contact', keywords: 'phone number' },
  { label: 'Picture', view: 'avatar', keywords: 'profile avatar photo' },
  { label: 'Password', view: 'password', keywords: 'reset security' },
  { label: 'Data export', view: 'privacy', keywords: 'download finance zip backup' },
];
type ProfileChanges = Partial<Pick<ProfileData, 'fullName' | 'preferredName' | 'location' | 'timezone' | 'phoneNumbers'>>;
type ProfileUpdate = UseMutationResult<ProfileData, Error, ProfileChanges>;
const timezones = [
  ['America/New_York', 'Eastern Time (ET)'], ['America/Chicago', 'Central Time (CT)'],
  ['America/Denver', 'Mountain Time (MT)'], ['America/Los_Angeles', 'Pacific Time (PT)'],
  ['Europe/London', 'London'], ['Europe/Paris', 'Paris'], ['Asia/Tokyo', 'Tokyo (JST)'], ['Asia/Shanghai', 'Shanghai (CST)'],
] as const;
const pictureTypes = ['image/jpeg', 'image/jpg', 'image/png', 'image/webp'];
const noPhones: string[] = [];

const Profile = () => {
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const { logout } = useAuthStore();
  const [emailChangeStep, setEmailChangeStep] = useState<'request' | 'confirm' | null>(null);
  const [newEmail, setNewEmail] = useState('');
  const [resetEmail, setResetEmail] = useState('');
  const [editor, setEditor] = useState<'account' | 'contact' | 'avatar' | 'password' | null>(null);
  const [notice, setNotice] = useState('');
  const [settingsSearch, setSettingsSearch] = useState('');
  const settings = useRef<HTMLDivElement>(null);
  const pendingFocus = useRef<{ target?: string }>();
  const [activeTab, setActiveTab] = useUrlView(profileViews, 'account');
  useEffect(() => {
    setNotice('');
    const request = pendingFocus.current;
    pendingFocus.current = undefined;
    if (request) {
      const current = settings.current;
      (request.target ? current?.querySelector<HTMLElement>(`#${request.target}`) : current?.querySelector<HTMLElement>('h2'))?.focus();
    }
  }, [activeTab]);

  const { data: profile, isLoading, error, refetch } = useQuery<ProfileData>({
    queryKey: ['profile'],
    queryFn: () => api.get('/profiles').then(res => res.data),
  });

  const updateMutation = useMutation({
    mutationFn: ({ fullName, preferredName, location, timezone, phoneNumbers }: ProfileChanges) =>
      api.put<ProfileData>('/profiles', {
        full_name: fullName, preferred_name: preferredName, location, timezone, phone_numbers: phoneNumbers,
      }).then(response => response.data),
    onSuccess: saved => {
      queryClient.setQueryData(['profile'], saved);
      setEditor(null);
      setNotice('Profile updated.');
    },
  });

  const avatarMutation = useMutation({
    mutationFn: (file: File) => {
      const formData = new FormData();
      formData.append('avatar', file);
      return api.post<{ profileImageUrl?: string }>('/profiles/avatar', formData, {
        headers: { 'Content-Type': 'multipart/form-data' },
      });
    },
    onSuccess: async ({ data }) => {
      const picture = data.profileImageUrl;
      if (picture) queryClient.setQueryData<ProfileData>(['profile'], previous => previous && { ...previous, profileImageUrl: picture });
      await queryClient.invalidateQueries({ queryKey: ['profile'] });
      setEditor(null);
      setNotice('Profile picture updated.');
    },
  });

  const passwordResetRequestMutation = useMutation({
    mutationFn: (email: string) => api.post('/auth/password-reset/request', { email }),
    onSuccess: (_response, email) => {
      setEditor(null);
      setResetEmail(email);
    },
  });
  const settingsBusy = updateMutation.isPending || avatarMutation.isPending || passwordResetRequestMutation.isPending;

  const emailChangeRequestMutation = useMutation({
    mutationFn: (newEmail: string) => api.post('/auth/email-change/request', { newEmail }),
    onSuccess: () => setEmailChangeStep('confirm'),
  });

  const finishSecurityChange = (accountChange: 'email' | 'password') => {
    logout();
    // Commit this redirect before the protected route can issue its own.
    navigate('/login', { replace: true, flushSync: true, state: { accountChange } });
  };

  const handleEmailChangeRequest = (e: React.FormEvent) => {
    e.preventDefault();
    emailChangeRequestMutation.mutate(newEmail);
  };

  if (isLoading) return <div className="profile-loading">Loading profile...</div>;
  if (error && !profile) {
    return <ErrorMessage message="Failed to load profile" onRetry={() => { void refetch(); }} />;
  }
  const account = profileFormValues(profile);
  const phones = profile?.phoneNumbers ?? profile?.phone_numbers ?? noPhones;
  const displayName = account.preferredName || account.fullName || 'Your profile';
  const goTo = (view: ProfileView, target?: string) => {
    if (view === activeTab) {
      if (target) settings.current?.querySelector<HTMLElement>(`#${target}`)?.focus();
      return;
    }
    pendingFocus.current = { target };
    setActiveTab(view);
  };
  const terms = settingsSearch.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const matches = terms.length ? settingsIndex.filter(({ label, keywords }) =>
    terms.every(term => `${label} ${keywords}`.toLowerCase().includes(term))) : [];
  const openSetting = (match: typeof settingsIndex[number]) => {
    setSettingsSearch('');
    if (match.view === activeTab && !match.target) settings.current?.querySelector<HTMLElement>('h2')?.focus();
    else goTo(match.view, match.target);
  };
  const openEditor = (kind: NonNullable<typeof editor>) => {
    updateMutation.reset();
    avatarMutation.reset();
    passwordResetRequestMutation.reset();
    setNotice('');
    setEditor(kind);
  };

  return (
    <div className="profile-container">
      <header className="profile-header">
        <div className="profile-picture-section">
          <ProfilePicture profile={profile} />
          <div className="profile-name-section">
            <h1>Profile settings</h1>
            <p><strong>{displayName}</strong> <span>· Personal account</span></p>
          </div>
        </div>
      </header>

      <form className="profile-settings-search" role="search" aria-label="Profile settings search" onSubmit={event => {
        event.preventDefault();
        if (!settingsBusy && matches.length === 1) openSetting(matches[0]);
      }}>
        <label htmlFor="find-profile-setting">Find a setting</label>
        <input id="find-profile-setting" type="search" value={settingsSearch} placeholder="Try dark mode, draft recovery, or export"
          onChange={event => setSettingsSearch(event.currentTarget.value)}
          onKeyDown={event => { if (event.key === 'Escape') setSettingsSearch(''); }} />
        {matches.length > 0 && <div className="profile-setting-matches" role="group" aria-label="Matching settings">
          {matches.map(match => <button key={match.label} type="button" className="btn-secondary"
            disabled={settingsBusy} onClick={() => openSetting(match)}>{match.label}</button>)}
        </div>}
        {terms.length > 0 && matches.length === 0 && <p role="status">No matching setting. Try a different word.</p>}
      </form>

      <div className="profile-settings-layout">
        <nav className="profile-settings-nav" aria-label="Profile settings">
          {profileViews.map(view => <button key={view.id} type="button" className="btn-secondary"
            disabled={settingsBusy} aria-current={activeTab === view.id ? 'page' : undefined} onClick={() => goTo(view.id)}>{view.label}</button>)}
        </nav>
        <label className="profile-settings-picker">Profile settings
          <select value={activeTab} disabled={settingsBusy} onChange={event => {
            const view = profileViews.find(item => item.id === event.target.value);
            if (view) goTo(view.id);
          }}>
            {profileViews.map(view => <option key={view.id} value={view.id}>{view.label}</option>)}
          </select>
        </label>
        <div className="profile-settings-content" ref={settings}>
          <p className="profile-notice" role="status">{notice}</p>
          {activeTab === 'privacy' && <FinanceDataExport />}
          {activeTab === 'workspace' && <WorkspacePreferences />}
          {activeTab === 'account' && <>
            <section className="profile-panel" aria-labelledby="profile-account">
              <div className="profile-section-heading">
                <div><h2 id="profile-account" tabIndex={-1}>Account</h2><p>Your name and preferences.</p></div>
                <button className="btn-primary" type="button" aria-haspopup="dialog" onClick={() => openEditor('account')}>Edit account</button>
              </div>
              <dl className="profile-details">
                {[
                  ['Full name', account.fullName], ['Preferred name', account.preferredName], ['Location', account.location],
                  ['Time zone', timezones.find(([zone]) => zone === account.timezone)?.[1] ?? account.timezone],
                ].map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value || 'Not set'}</dd></div>)}
              </dl>
              <div className="profile-inset profile-row">
                <div><h3>Sign-in email</h3><p>{profile?.email || 'Not available'}</p><small>A new address takes effect after verification.</small></div>
                <button className="btn-secondary" type="button" aria-haspopup="dialog" onClick={() => setEmailChangeStep('request')}>Change Email</button>
              </div>
            </section>
          </>}
          {activeTab === 'contact' && <section className="profile-panel" aria-labelledby="profile-contact">
            <div className="profile-section-heading">
              <div><h2 id="profile-contact" tabIndex={-1}>Contact</h2><p>Phone numbers saved to your profile.</p></div>
              <button className="btn-primary" type="button" aria-haspopup="dialog" onClick={() => openEditor('contact')}>Edit phone numbers</button>
            </div>
            {phones.length ? <ul className="profile-phone-list" aria-label="Saved phone numbers">
              {phones.map((phone, index) => <li key={`${phone}-${index}`}>{phone}</li>)}
            </ul> : <p>No phone numbers saved.</p>}
          </section>}
          {activeTab === 'avatar' && <section className="profile-panel" aria-labelledby="profile-avatar">
            <div className="profile-section-heading"><div><h2 id="profile-avatar" tabIndex={-1}>Picture</h2><p>Your picture appears in the LifeOS header and profile.</p></div></div>
            <div className="profile-inset profile-row">
              <div className="profile-picture-section"><ProfilePicture profile={profile} /><strong>Current picture</strong></div>
              <button className="btn-primary" type="button" aria-haspopup="dialog" onClick={() => openEditor('avatar')}>Change picture</button>
            </div>
            <p>JPG, PNG, or WebP, up to 5 MB.</p>
          </section>}
          {activeTab === 'password' && <section className="profile-panel" aria-labelledby="profile-password">
            <div className="profile-section-heading"><div><h2 id="profile-password" tabIndex={-1}>Password</h2><p>Use your sign-in email to reset your password.</p></div></div>
            <div className="profile-inset"><h3>Reset destination</h3><p>{profile?.email || 'Not available'}</p>
              <small>Your current password stays unchanged until you verify a code and choose a new one.</small>
            </div>
            <div><button className="btn-primary" type="button" aria-haspopup="dialog" disabled={!profile?.email} onClick={() => openEditor('password')}>Reset Password</button></div>
          </section>}
        </div>
      </div>

      {editor === 'account' && <AccountEditor values={account} mutation={updateMutation} close={() => setEditor(null)} />}
      {editor === 'contact' && <ContactEditor phones={phones} mutation={updateMutation} close={() => setEditor(null)} />}
      {editor === 'avatar' && <PictureEditor profile={profile} mutation={avatarMutation} close={() => setEditor(null)} />}
      {editor === 'password' && profile?.email && <PasswordRequest
        email={profile.email} mutation={passwordResetRequestMutation} close={() => setEditor(null)} />}
      {emailChangeStep === 'request' && (
        <EmailChangeModal
          onClose={() => {
            setEmailChangeStep(null);
            setNewEmail('');
            emailChangeRequestMutation.reset();
          }}
          onSubmit={handleEmailChangeRequest}
          newEmail={newEmail}
          setNewEmail={setNewEmail}
          pending={emailChangeRequestMutation.isPending}
          failed={emailChangeRequestMutation.isError}
        />
      )}

      {resetEmail && <PasswordResetModal initialEmail={resetEmail} codeAlreadySent
        onClose={() => setResetEmail('')} onSuccess={() => finishSecurityChange('password')} />}
      <VerificationModal isOpen={emailChangeStep === 'confirm'}
        onClose={() => setEmailChangeStep('request')} email={newEmail}
        onChangeEmail={() => setEmailChangeStep('request')}
        onResendCode={() => api.post('/auth/email-change/request', { newEmail })}
        onSubmitCode={async code => { await api.post('/auth/email-change/confirm', { code }); }}
        onSuccess={() => finishSecurityChange('email')}
        title="Verify Email Change" message="Enter the 6-digit code sent to your new email address:" />
    </div>
  );
};

function profileFormValues(profile?: ProfileData) {
  return {
    fullName: profile?.fullName ?? profile?.full_name ?? '',
    preferredName: profile?.preferredName ?? profile?.preferred_name ?? '',
    location: profile?.location ?? '',
    timezone: profile?.timezone ?? '',
  };
}

function ProfilePicture({ profile, preview }: { profile?: ProfileData; preview?: string }) {
  const picture = preview || profile?.profileImageUrl || profile?.profile_image_url;
  const email = useAuthStore(state => state.user?.email);
  return <div className="profile-picture-wrapper" aria-hidden="true">
    {picture ? <img src={picture} alt="" className="profile-picture" />
      : <div className="profile-picture-placeholder">{profileInitials(profile, email)}</div>}
  </div>;
}

function useProfileEditorClose(message: string | null, pending: boolean, close: () => void) {
  const confirm = useConfirmDraftDiscard();
  useDraftNavigationWarning(pending ? 'Wait for this request to finish.' : message, close, undefined, undefined, undefined, pending);
  return () => {
    if (!pending) confirm(message, close);
  };
}

function ProfileSave({ mutation, dirty, cancel }: { mutation: ProfileUpdate; dirty: boolean; cancel: () => void }) {
  return <>
    {mutation.isError && <ErrorMessage message="Could not save your profile. Your changes are still here; try again." />}
    <div className="profile-edit-actions">
      <button type="submit" className="btn-primary" disabled={!dirty || mutation.isPending}>{mutation.isPending ? 'Saving…' : 'Save Changes'}</button>
      <button type="button" className="btn-secondary" disabled={mutation.isPending} onClick={cancel}>Cancel</button>
    </div>
  </>;
}

function AccountEditor({ values, mutation, close }: {
  values: ReturnType<typeof profileFormValues>; mutation: ProfileUpdate; close: () => void;
}) {
  const { register, handleSubmit, formState: { isDirty, dirtyFields } } = useForm({ defaultValues: values });
  const cancel = useProfileEditorClose(isDirty ? 'Discard unsaved account changes?' : null, mutation.isPending, close);
  return <RecordDialog title="Edit account" close={cancel} className="profile-dialog" focusTitle>
    <form onSubmit={handleSubmit(data => {
      if (!isDirty || mutation.isPending) return;
      const changed = Object.keys(dirtyFields) as (keyof typeof data)[];
      mutation.mutate(Object.fromEntries(changed.map(key => [key, data[key].trim()])));
    })}>
      <fieldset disabled={mutation.isPending} className="profile-edit-fields">
        <label htmlFor="profile-full-name">Full Name<input id="profile-full-name" autoComplete="name" {...register('fullName')} /></label>
        <label htmlFor="profile-preferred-name">Preferred Name<input id="profile-preferred-name" autoComplete="nickname" {...register('preferredName')} /></label>
        <label htmlFor="profile-location">Location<input id="profile-location" placeholder="City, Country" {...register('location')} /></label>
        <label htmlFor="profile-timezone">Time zone<select id="profile-timezone" {...register('timezone')}>
          <option value="">Not set</option>
          {values.timezone && !timezones.some(([id]) => id === values.timezone) && <option value={values.timezone}>{values.timezone}</option>}
          {timezones.map(([id, label]) => <option key={id} value={id}>{label}</option>)}
        </select></label>
      </fieldset>
      <ProfileSave mutation={mutation} dirty={isDirty} cancel={cancel} />
    </form>
  </RecordDialog>;
}

function ContactEditor({ phones, mutation, close }: { phones: string[]; mutation: ProfileUpdate; close: () => void }) {
  const [draft, setDraft] = useState(() => [...phones]);
  const [original] = useState(phones);
  const controls = useRef<HTMLFieldSetElement>(null);
  const entered = draft.map(phone => phone.trim()).filter(Boolean);
  const dirty = JSON.stringify(entered) !== JSON.stringify(original);
  const cancel = useProfileEditorClose(dirty ? 'Discard unsaved contact changes?' : null, mutation.isPending, close);
  const focusPhone = (index: number) => requestAnimationFrame(() => {
    const fieldset = controls.current;
    (fieldset?.querySelectorAll('input')[index] ?? fieldset?.querySelector<HTMLElement>('#profile-add-phone'))?.focus();
  });
  return <RecordDialog title="Edit phone numbers" close={cancel} className="profile-dialog" focusTitle>
    <form onSubmit={event => {
      event.preventDefault();
      if (dirty && !mutation.isPending) mutation.mutate({ phoneNumbers: entered });
    }}>
      <fieldset ref={controls} disabled={mutation.isPending} className="profile-edit-fields">
        {draft.map((phone, index) => <div key={index} className="phone-number-row">
          <label htmlFor={`profile-phone-${index}`}>Phone number {index + 1}
            <input id={`profile-phone-${index}`} type="tel" value={phone} placeholder="+1 202 555 0100"
              onChange={event => setDraft(draft.map((value, i) => i === index ? event.target.value : value))} />
          </label>
          <button type="button" className="btn-secondary" aria-label={`Remove phone number ${index + 1}`}
            onClick={() => { setDraft(draft.filter((_, i) => i !== index)); focusPhone(Math.min(index, draft.length - 2)); }}>Remove</button>
        </div>)}
        <div><button id="profile-add-phone" type="button" className="btn-secondary"
          onClick={() => { setDraft([...draft, '']); focusPhone(draft.length); }}>Add Phone Number</button></div>
      </fieldset>
      <ProfileSave mutation={mutation} dirty={dirty} cancel={cancel} />
    </form>
  </RecordDialog>;
}

function PasswordRequest({ email, mutation, close }: {
  email: string; mutation: { isPending: boolean; error: Error | null; mutate: (email: string) => void }; close: () => void;
}) {
  const cancel = useProfileEditorClose(null, mutation.isPending, close);
  return <RecordDialog title="Send a reset code" close={cancel} className="profile-dialog" focusTitle>
    <p>We’ll send a verification code to <strong>{email}</strong>. You can choose a new password after verification.</p>
    {mutation.error && <ErrorMessage message={authRequestError(mutation.error, 'Could not request a reset code.')} />}
    <div className="profile-edit-actions">
      <button type="button" className="btn-primary" disabled={mutation.isPending} onClick={() => mutation.mutate(email)}>
        {mutation.isPending ? 'Sending…' : 'Send reset code'}
      </button>
      <button type="button" className="btn-secondary" disabled={mutation.isPending} onClick={cancel}>Cancel</button>
    </div>
  </RecordDialog>;
}

function PictureEditor({ profile, mutation, close }: {
  profile?: ProfileData;
  mutation: { isPending: boolean; error: Error | null; mutate: (file: File) => void; reset: () => void };
  close: () => void;
}) {
  const [file, setFile] = useState<File>();
  const [preview, setPreview] = useState<string>();
  const [fileError, setFileError] = useState('');
  const cancel = useProfileEditorClose(file ? 'Discard the selected profile picture?' : null, mutation.isPending, close);
  useEffect(() => {
    if (!file) { setPreview(undefined); return; }
    const url = URL.createObjectURL(file);
    setPreview(url);
    return () => URL.revokeObjectURL(url);
  }, [file]);
  return <RecordDialog title="Change picture" close={cancel} className="profile-dialog" focusTitle>
    <form onSubmit={event => {
      event.preventDefault();
      if (file && !mutation.isPending) mutation.mutate(file);
    }}>
      <div className="profile-row">
        <div className="profile-picture-section"><ProfilePicture profile={profile} preview={preview} /><strong>{file ? 'Preview' : 'Current picture'}</strong></div>
        <label className="avatar-upload-label">
          <input type="file" accept={pictureTypes.join(',')} disabled={mutation.isPending} onChange={event => {
            const selected = event.currentTarget.files?.[0];
            event.currentTarget.value = '';
            if (!selected) return;
            mutation.reset();
            if (!pictureTypes.includes(selected.type) || selected.size > 5 * 1024 * 1024) {
              setFile(undefined);
              setFileError('Choose a JPG, PNG, or WebP file up to 5 MB.');
              return;
            }
            setFileError('');
            setFile(selected);
          }} />
          <span>Choose photo</span>
        </label>
      </div>
      {file && <p>{file.name}</p>}
      {fileError && <ErrorMessage message={fileError} />}
      {mutation.error && <ErrorMessage message={authRequestError(mutation.error, 'Could not upload your profile picture. Try again.')} />}
      <div className="profile-edit-actions">
        <button type="submit" className="btn-primary" disabled={!file || mutation.isPending}>{mutation.isPending ? 'Uploading…' : 'Save picture'}</button>
        <button type="button" className="btn-secondary" disabled={mutation.isPending} onClick={cancel}>Cancel</button>
      </div>
    </form>
  </RecordDialog>;
}

// Email Change Modal Component
const EmailChangeModal = ({
  onClose,
  onSubmit,
  newEmail,
  setNewEmail,
  pending,
  failed,
}: {
  onClose: () => void;
  onSubmit: (e: React.FormEvent) => void;
  newEmail: string;
  setNewEmail: (email: string) => void;
  pending: boolean;
  failed: boolean;
}) => {
  const cancel = useProfileEditorClose(newEmail.trim() ? 'Discard the new email address?' : null, pending, onClose);
  return (
    <AuthDialog title="Change Email" onClose={cancel}>
          <form onSubmit={onSubmit}>
            <div className="form-group">
              <label htmlFor="profile-new-email">New Email Address</label>
              <input
                id="profile-new-email"
                type="email"
                value={newEmail}
                onChange={(e) => setNewEmail(e.target.value)}
                required
                disabled={pending}
              />
            </div>
            <p className="modal-warning">
              After changing your email, you will be logged out on all devices for security.
            </p>
            {failed && <ErrorMessage message="Could not send the verification code. Check the email address and try again." />}
            <button type="submit" className="btn-primary" disabled={pending}>
              {pending ? 'Sending…' : 'Send Verification Code'}
            </button>
          </form>
    </AuthDialog>
  );
};

export default Profile;
