import { useAppearancePreference } from '../hooks/useAppearancePreference';

export default function AppearanceSelect({ id, description }: { id?: string; description?: string }) {
  const { appearance, setAppearance, storageError } = useAppearancePreference();
  return <>
    <label>Appearance
      <select id={id} aria-describedby={description} value={appearance} onChange={event => setAppearance(event.currentTarget.value)}>
        <option value="system">Use device setting</option>
        <option value="light">Light</option>
        <option value="dark">Dark</option>
      </select>
    </label>
    {storageError && <p role="alert">Appearance changed for this tab only. Browser storage unavailable.</p>}
  </>;
}
