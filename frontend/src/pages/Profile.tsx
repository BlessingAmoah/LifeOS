import { useState, useEffect } from 'react';
import { useUrlView } from '../hooks/useUrlView';
import { useQuery, useMutation, useQueryClient, type UseMutationResult } from '@tanstack/react-query';
import { useForm } from 'react-hook-form';
import api from '../services/api';
import { useAuthStore } from '../context/AuthContext';
import VerificationModal from '../components/VerificationModal';
import GroupedViews from '../components/GroupedViews';
import ErrorMessage from '../components/ErrorMessage';
import { confirmDraftDiscard, useDraftNavigationWarning } from '../components/DraftNavigationGuard';
import AuthDialog from '../components/AuthDialog';
import FinanceDataExport from '../components/FinanceDataExport';
import './Profile.css';

interface ProfileData {
  fullName?: string | null;
  full_name?: string | null; // Backend returns snake_case
  preferredName?: string | null;
  preferred_name?: string | null;
  email: string;
  location: string | null;
  timezone: string | null;
  phoneNumbers?: string[];
  phone_numbers?: string[]; // Backend returns snake_case
  identityStatement?: string | null;
  identity_statement?: string | null; // Backend returns snake_case
  lifePillars?: string[];
  life_pillars?: string[];
  personalRules?: string[];
  personal_rules?: string[];
  strengths?: string[];
  strengths_backend?: string[];
  growthAreas?: string[];
  growth_areas?: string[];
  visionShortTerm?: string | null;
  vision_short_term?: string | null; // Backend returns snake_case
  visionCurrentFocusTheme?: string | null;
  vision_current_focus_theme?: string | null;
  visionTopPriorities?: string[];
  vision_top_priorities?: string[];
  visionSeasonOfLife?: string | null;
  vision_season_of_life?: string | null;
  visionLongTerm?: string | null;
  vision_long_term?: string | null; // Backend returns snake_case
  visionCareer?: string | null;
  vision_career?: string | null;
  visionLifestyle?: string | null;
  vision_lifestyle?: string | null;
  visionFinancial?: string | null;
  vision_financial?: string | null;
  visionSpiritual?: string | null;
  vision_spiritual?: string | null;
  coreValues?: string[];
  core_values?: string[]; // Backend returns snake_case
  profileImageUrl?: string | null;
  profile_image_url?: string | null; // Backend returns snake_case
}

const settings = [
  { label: 'Personal details', items: [{ id: 'account', label: 'Account Info' }, { id: 'contact', label: 'Contact Info' }, { id: 'avatar', label: 'Profile Picture' }] },
  { label: 'Security', items: [{ id: 'password', label: 'Password Reset' }] },
  { label: 'Privacy & data', items: [{ id: 'privacy', label: 'Data Export' }] },
] as const;
type ProfileView = typeof settings[number]['items'][number]['id'];
type ProfileUpdate = UseMutationResult<ProfileData, Error, Partial<ProfileData>>;
const profileViews = settings.flatMap<{ id: ProfileView }>(group => group.items);

const Profile = () => {
  const queryClient = useQueryClient();
  const { logout } = useAuthStore();
  const [showEmailChange, setShowEmailChange] = useState(false);
  const [emailChangeStep, setEmailChangeStep] = useState<'request' | 'confirm'>('request');
  const [newEmail, setNewEmail] = useState('');
  const [showVerificationModal, setShowVerificationModal] = useState(false);
  const [verificationType, setVerificationType] = useState<'password' | 'email'>('password');
  const [activeTab, setActiveTab] = useUrlView(profileViews, 'account');

  const { data: profile, isLoading, error, refetch } = useQuery<ProfileData>({
    queryKey: ['profile'],
    queryFn: () => api.get('/profiles').then(res => res.data),
  });

  const updateMutation = useMutation({
    mutationFn: (data: Partial<ProfileData>) => {
      // Convert camelCase to snake_case for backend
      const backendData: any = {};
      if (data.fullName !== undefined) backendData.full_name = data.fullName;
      if (data.preferredName !== undefined) backendData.preferred_name = data.preferredName;
      if (data.location !== undefined) backendData.location = data.location;
      if (data.timezone !== undefined) backendData.timezone = data.timezone;
      if (data.phoneNumbers !== undefined) backendData.phone_numbers = data.phoneNumbers;
      if (data.identityStatement !== undefined) backendData.identity_statement = data.identityStatement;
      if (data.lifePillars !== undefined) backendData.life_pillars = data.lifePillars;
      if (data.personalRules !== undefined) backendData.personal_rules = data.personalRules;
      if (data.strengths !== undefined) backendData.strengths = data.strengths;
      if (data.growthAreas !== undefined) backendData.growth_areas = data.growthAreas;
      if (data.visionShortTerm !== undefined) backendData.vision_short_term = data.visionShortTerm;
      if (data.visionCurrentFocusTheme !== undefined) backendData.vision_current_focus_theme = data.visionCurrentFocusTheme;
      if (data.visionTopPriorities !== undefined) backendData.vision_top_priorities = data.visionTopPriorities;
      if (data.visionSeasonOfLife !== undefined) backendData.vision_season_of_life = data.visionSeasonOfLife;
      if (data.visionLongTerm !== undefined) backendData.vision_long_term = data.visionLongTerm;
      if (data.visionCareer !== undefined) backendData.vision_career = data.visionCareer;
      if (data.visionLifestyle !== undefined) backendData.vision_lifestyle = data.visionLifestyle;
      if (data.visionFinancial !== undefined) backendData.vision_financial = data.visionFinancial;
      if (data.visionSpiritual !== undefined) backendData.vision_spiritual = data.visionSpiritual;
      if (data.coreValues !== undefined) backendData.core_values = data.coreValues;
      return api.put<ProfileData>('/profiles', backendData).then(response => response.data);
    },
    onSuccess: saved => {
      queryClient.setQueryData(['profile'], saved);
    },
  });

  const avatarMutation = useMutation({
    mutationFn: (file: File) => {
      const formData = new FormData();
      formData.append('avatar', file);
      return api.post('/profiles/avatar', formData, {
        headers: { 'Content-Type': 'multipart/form-data' },
      });
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['profile'] });
      alert('Profile picture updated!');
    },
  });

  const passwordResetRequestMutation = useMutation({
    mutationFn: (email: string) => api.post('/auth/password-reset/request', { email }),
    onSuccess: () => {
      setVerificationType('password');
      setShowVerificationModal(true);
    },
  });

  const passwordResetConfirmMutation = useMutation({
    mutationFn: (data: { email: string; code: string; newPassword: string }) =>
      api.post('/auth/password-reset/confirm', data),
    onSuccess: () => {
      alert('Password reset successfully! You will be logged out for security.');
      logout();
      window.location.href = '/login';
    },
  });

  const emailChangeRequestMutation = useMutation({
    mutationFn: (newEmail: string) => api.post('/auth/email-change/request', { newEmail }),
    onSuccess: () => {
      setEmailChangeStep('confirm');
      setVerificationType('email');
      setShowVerificationModal(true);
    },
  });

  const emailChangeConfirmMutation = useMutation({
    mutationFn: (code: string) => api.post('/auth/email-change/confirm', { code }),
    onSuccess: () => {
      alert('Email changed successfully! You will be logged out on all devices for security.');
      logout();
      window.location.href = '/login';
    },
  });

  const handleAvatarUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file) {
      avatarMutation.mutate(file);
    }
  };

  const handlePasswordReset = () => {
    if (profile?.email) {
      passwordResetRequestMutation.mutate(profile.email);
    }
  };

  const handleEmailChangeRequest = (e: React.FormEvent) => {
    e.preventDefault();
    emailChangeRequestMutation.mutate(newEmail);
  };

  const handleVerificationSuccess = (_token?: string, code?: string) => {
    if (!code) return;
    
    if (verificationType === 'password') {
      const newPassword = prompt('Enter your new password (min 8 characters):');
      if (newPassword && newPassword.length >= 8) {
        passwordResetConfirmMutation.mutate({
          email: profile?.email || '',
          code,
          newPassword,
        });
      }
    } else if (verificationType === 'email') {
      emailChangeConfirmMutation.mutate(code);
    }
    setShowVerificationModal(false);
  };

  const handlePasswordResetCode = async (code: string) => {
    // Just validate the code format, actual reset happens in handleVerificationSuccess
    if (code.length !== 6) {
      throw new Error('Code must be 6 digits');
    }
  };

  const handleEmailChangeCode = async (code: string) => {
    // Just validate the code format, actual change happens in handleVerificationSuccess
    if (code.length !== 6) {
      throw new Error('Code must be 6 digits');
    }
  };

  if (isLoading) return <div className="profile-loading">Loading profile...</div>;
  if (error && !profile) {
    return <ErrorMessage message="Failed to load profile" onRetry={() => { void refetch(); }} />;
  }

  return (
    <div className="profile-container">
      <div className="profile-header">
        <div className="profile-picture-section">
          <div className="profile-picture-wrapper">
            {(profile?.profileImageUrl || profile?.profile_image_url) ? (
              <img src={String(profile.profileImageUrl || profile.profile_image_url || '')} alt="Profile" className="profile-picture" />
            ) : (
              <div className="profile-picture-placeholder">
                {(profile?.fullName || profile?.full_name)?.[0]?.toUpperCase() || 'U'}
              </div>
            )}
          </div>
          <div className="profile-name-section">
            <h1>{profile?.fullName || profile?.full_name || 'Your Name'}</h1>
            <p className="profile-email">{profile?.email}</p>
            {profile?.location && <p className="profile-location">📍 {profile.location}</p>}
            {profile?.timezone && <p className="profile-timezone">🕐 {profile.timezone}</p>}
          </div>
        </div>
      </div>

      <GroupedViews<ProfileView> label="Profile settings" groups={settings} active={activeTab} onChange={setActiveTab}
        disabled={updateMutation.isPending || avatarMutation.isPending} />

      <div className="profile-content">
        {activeTab === 'privacy' && <FinanceDataExport />}
        {activeTab === 'account' && (
          <AccountSection
            profile={profile}
            updateMutation={updateMutation}
            onEmailChange={() => setShowEmailChange(true)}
          />
        )}

        {activeTab === 'contact' && (
          <ContactSection
            profile={profile}
            updateMutation={updateMutation}
          />
        )}

        {activeTab === 'password' && (
          <PasswordSection
            onPasswordReset={handlePasswordReset}
          />
        )}

        {activeTab === 'avatar' && (
          <AvatarSection
            profile={profile}
            onAvatarUpload={handleAvatarUpload}
            avatarMutation={avatarMutation}
          />
        )}
      </div>

      {showEmailChange && emailChangeStep === 'request' && (
        <EmailChangeModal
          onClose={() => {
            setShowEmailChange(false);
            setNewEmail('');
            setEmailChangeStep('request');
            emailChangeRequestMutation.reset();
          }}
          onSubmit={handleEmailChangeRequest}
          newEmail={newEmail}
          setNewEmail={setNewEmail}
          pending={emailChangeRequestMutation.isPending}
          failed={emailChangeRequestMutation.isError}
        />
      )}

      <VerificationModal
        isOpen={showVerificationModal}
        onClose={() => {
          setShowVerificationModal(false);
          if (verificationType === 'email') setEmailChangeStep('request');
        }}
        email={verificationType === 'password' ? profile?.email || '' : newEmail}
        onResendCode={() => verificationType === 'password'
          ? api.post('/auth/password-reset/request', { email: profile?.email })
          : api.post('/auth/email-change/request', { newEmail })}
        onSuccess={(token, code) => handleVerificationSuccess(token, code)}
        onSubmitCode={
          verificationType === 'password'
            ? handlePasswordResetCode
            : verificationType === 'email'
            ? handleEmailChangeCode
            : undefined
        }
        title={
          verificationType === 'password'
            ? 'Verify Password Reset'
            : 'Verify Email Change'
        }
        message={
          verificationType === 'password'
            ? 'Enter the 6-digit code sent to your email. After verification, you will be asked to enter your new password.'
            : 'Enter the 6-digit code sent to your new email address'
        }
      />
    </div>
  );
};

// Account Section Component
const AccountSection = ({
  profile,
  updateMutation,
  onEmailChange,
}: {
  profile: ProfileData | undefined;
  updateMutation: ProfileUpdate;
  onEmailChange: () => void;
}) => {
  const { register, handleSubmit, reset, formState: { isDirty, dirtyFields } } = useForm({ defaultValues: profileFormValues(profile) });
  const changes = [
    dirtyFields.fullName && 'Full name', dirtyFields.preferredName && 'Preferred name',
    dirtyFields.location && 'Location', dirtyFields.timezone && 'Timezone',
  ].filter(Boolean).join(', ');
  useEffect(() => {
    if (!isDirty) reset(profileFormValues(profile));
  }, [profile, reset, isDirty]);
  const warning = isDirty ? 'Discard unsaved account changes?' : null;
  const discard = () => { reset(profileFormValues(profile)); updateMutation.reset(); };
  useDraftNavigationWarning(warning, discard);

  return (
    <form onSubmit={handleSubmit(data => {
      if (isDirty && !updateMutation.isPending) updateMutation.mutate(data, { onSuccess: saved => reset(profileFormValues(saved)) });
    })}
      className="profile-form">
      <fieldset disabled={updateMutation.isPending} className="profile-edit-fields">
      <div className="form-group">
        <label htmlFor="profile-full-name">Full Name</label>
        <input id="profile-full-name" type="text" {...register('fullName')} />
      </div>

      <div className="form-group">
        <label htmlFor="profile-preferred-name">Preferred Name</label>
        <input id="profile-preferred-name" type="text" {...register('preferredName')} placeholder="Name you prefer to be called" />
      </div>

      <div className="form-group">
        <label htmlFor="profile-email">Email</label>
        <input id="profile-email" type="email" value={profile?.email || ''} disabled className="read-only" />
        <button type="button" className="link-button" onClick={onEmailChange}>
          Change Email
        </button>
      </div>

      <div className="form-group">
        <label htmlFor="profile-location">Location</label>
        <input id="profile-location" type="text" {...register('location')} placeholder="City, Country" />
      </div>

      <div className="form-group">
        <label htmlFor="profile-timezone">Timezone</label>
        <select id="profile-timezone" {...register('timezone')}>
          <option value="">Select timezone</option>
          <option value="America/New_York">Eastern Time (ET)</option>
          <option value="America/Chicago">Central Time (CT)</option>
          <option value="America/Denver">Mountain Time (MT)</option>
          <option value="America/Los_Angeles">Pacific Time (PT)</option>
          <option value="Europe/London">London (GMT)</option>
          <option value="Europe/Paris">Paris (CET)</option>
          <option value="Asia/Tokyo">Tokyo (JST)</option>
          <option value="Asia/Shanghai">Shanghai (CST)</option>
        </select>
      </div>

      </fieldset>
      <ProfileSave mutation={updateMutation} changes={isDirty ? changes : ''} discard={() => { if (confirmDraftDiscard(warning)) discard(); }} />
    </form>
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

function ProfileSave({ mutation, changes, discard }: { mutation: ProfileUpdate; changes: string; discard: () => void }) {
  return <div className="profile-save">
    {changes && mutation.isError && <ErrorMessage message="Could not save your profile. Your changes are still here; try again." />}
    <p role="status">{mutation.isPending ? 'Saving profile…' : changes ? `Changed: ${changes}` : mutation.isSuccess ? 'Profile updated.' : ''}</p>
    {changes && <div className="profile-edit-actions">
      <button type="submit" className="btn-primary" disabled={mutation.isPending}>Save Changes</button>
      <button type="button" className="btn-secondary" disabled={mutation.isPending} onClick={discard}>Discard edits</button>
    </div>}
  </div>;
}

// Contact Section Component
const ContactSection = ({
  profile,
  updateMutation,
}: {
  profile: ProfileData | undefined;
  updateMutation: ProfileUpdate;
}) => {
  const savedPhones = profile?.phoneNumbers ?? profile?.phone_numbers ?? [];
  const [draftPhones, setPhoneNumbers] = useState<string[] | null>(null);
  const phoneNumbers = draftPhones ?? savedPhones;
  const enteredPhones = phoneNumbers.map(phone => phone.trim()).filter(Boolean);
  const dirty = JSON.stringify(enteredPhones) !== JSON.stringify(savedPhones);
  const warning = dirty ? 'Discard unsaved contact changes?' : null;
  const discard = () => { setPhoneNumbers(null); updateMutation.reset(); };
  useDraftNavigationWarning(warning, discard);

  const onSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!dirty || updateMutation.isPending) return;
    updateMutation.mutate({ phoneNumbers: enteredPhones }, { onSuccess: () => setPhoneNumbers(null) });
  };

  const addPhoneNumber = () => {
    setPhoneNumbers([...phoneNumbers, '']);
  };

  const removePhoneNumber = (index: number) => {
    setPhoneNumbers(phoneNumbers.filter((_, i) => i !== index));
  };

  const updatePhoneNumber = (index: number, value: string) => {
    const updated = [...phoneNumbers];
    updated[index] = value;
    setPhoneNumbers(updated);
  };

  return (
    <form onSubmit={onSubmit} className="profile-form">
      <fieldset disabled={updateMutation.isPending} className="profile-edit-fields">
      <div className="form-group">
        <strong>Phone Numbers</strong>
        {phoneNumbers.map((phone, index) => (
          <div key={index} className="phone-number-row">
            <input
              type="tel"
              aria-label={`Phone number ${index + 1}`}
              value={phone}
              onChange={(e) => updatePhoneNumber(index, e.target.value)}
              placeholder="+1-234-567-8900"
            />
            <button
              type="button"
              onClick={() => removePhoneNumber(index)}
              className="remove-button"
            >
              Remove
            </button>
          </div>
        ))}
        <button type="button" onClick={addPhoneNumber} className="add-button">
          + Add Phone Number
        </button>
      </div>

      </fieldset>
      <ProfileSave mutation={updateMutation} changes={dirty ? `Phone numbers (${enteredPhones.length})` : ''}
        discard={() => { if (confirmDraftDiscard(warning)) discard(); }} />
    </form>
  );
};

// Password Section Component
const PasswordSection = ({
  onPasswordReset,
}: {
  onPasswordReset: () => void;
}) => {
  return (
    <div className="profile-form">
      <div className="form-group">
        <h3>Password Reset</h3>
        <p>We’ll email you a verification code.</p>
      </div>
      <button type="button" className="btn-primary" onClick={onPasswordReset}>
        Reset Password
      </button>
    </div>
  );
};

// Avatar Section Component
const AvatarSection = ({
  profile,
  onAvatarUpload,
  avatarMutation,
}: {
  profile: ProfileData | undefined;
  onAvatarUpload: (e: React.ChangeEvent<HTMLInputElement>) => void;
  avatarMutation: any;
}) => {
  return (
    <div className="profile-form">
      <div className="form-group">
        <h3>Profile Picture</h3>
        <p>Upload a profile picture to personalize your account.</p>
      </div>
      <div className="avatar-upload-section">
        <div className="profile-picture-wrapper">
          {(profile?.profileImageUrl || profile?.profile_image_url) ? (
            <img src={String(profile.profileImageUrl || profile.profile_image_url || '')} alt="Profile" className="profile-picture" />
          ) : (
            <div className="profile-picture-placeholder">
              {(profile?.fullName || profile?.full_name)?.[0]?.toUpperCase() || 'U'}
            </div>
          )}
        </div>
        <label className="avatar-upload-label" title="Click to upload profile picture">
          <input
            type="file"
            accept="image/jpeg,image/jpg,image/png,image/webp"
            onChange={onAvatarUpload}
            disabled={avatarMutation.isPending}
          />
          <span className="avatar-upload-text">
            {avatarMutation.isPending ? 'Uploading...' : 'Upload Photo'}
          </span>
        </label>
      </div>
    </div>
  );
};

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
  return (
    <AuthDialog title="Change Email" onClose={() => {
      if (!pending && confirmDraftDiscard(newEmail.trim() ? 'Discard the new email address?' : null)) onClose();
    }}>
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
