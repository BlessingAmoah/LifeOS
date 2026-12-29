type NamedProfile = {
  preferredName?: string | null; preferred_name?: string | null;
  fullName?: string | null; full_name?: string | null;
} | null | undefined;

export function profileDisplayName(profile: NamedProfile, email?: string | null) {
  return profile?.preferredName || profile?.preferred_name || profile?.fullName || profile?.full_name || email || 'User';
}

export function profileInitials(profile: NamedProfile, email?: string | null) {
  return profileDisplayName(profile, email).trim().split(/\s+/u).slice(0, 2)
    .map(part => Array.from(part)[0]).join('').toUpperCase() || 'U';
}
