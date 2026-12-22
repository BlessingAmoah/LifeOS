import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useDraftNavigationWarning } from '../components/DraftNavigationGuard';
import api from '../services/api';
import ErrorMessage from '../components/ErrorMessage';
import LoadingSpinner from '../components/LoadingSpinner';
import DetailPanel from '../components/DetailPanel';
import './GrowthPillar.css';

type Pillar = 'christian_life' | 'personal_growth';
interface GrowthContent {
  content: Record<string, string>;
  updated_at: string | null;
}

const ruleOfLife = [
  { key: 'upward', title: 'Upward', prompt: 'Prayer, worship, and your relationship with God.' },
  { key: 'inward', title: 'Inward', prompt: 'Rest, examination, and inner formation.' },
  { key: 'withward', title: 'Withward', prompt: 'Community, fellowship, and shared spiritual rhythms.' },
  { key: 'outward', title: 'Outward', prompt: 'Service, generosity, and love of neighbor.' },
];
const faithNotes = [
  { key: 'scripture_anchors', title: 'Scripture Anchors', prompt: 'Scripture references and reflections for this season.' },
  { key: 'intercession_legacy', title: 'Intercession & Legacy Log', prompt: 'People you are praying for and the legacy you hope to leave.' },
  { key: 'work_altar', title: 'Work-Altar Note (Avodah)', prompt: 'Reflect on work as service and worship.' },
];
const growthNotes = [
  { key: 'learning_themes', title: 'Learning Themes', prompt: 'What themes are shaping your learning in this season?' },
  { key: 'book_archive', title: 'Book Archive', prompt: 'Book titles, authors, insights, and reflections. No reading targets required.' },
  { key: 'relational_reflections', title: 'Relational Pattern Reflections', prompt: 'Notice patterns in relationships, communication, and boundaries.' },
  { key: 'character_notes', title: 'Character Formation Notes', prompt: 'Reflect on character, lessons learned, and who you are becoming.' },
];

const sectionGroups = {
  christian_life: [
    { title: 'Rule of Life', sections: ruleOfLife },
    { title: 'Faith notes', sections: faithNotes },
  ],
  personal_growth: [
    { title: 'Growth reflections', sections: growthNotes },
  ],
};

const GrowthPillar = ({ pillar }: { pillar: Pillar }) => {
  const christian = pillar === 'christian_life';
  const title = christian ? 'Christian Life' : 'Personal Growth';
  const client = useQueryClient();
  const queryKey = ['growth-content', pillar];
  const groups = sectionGroups[pillar];
  const firstSection = groups[0].sections[0];
  const [selectedKey, setSelectedKey] = useState(firstSection.key);
  const [draft, setDraft] = useState<Record<string, string> | null>(null);
  const { data, isLoading, error, refetch } = useQuery<GrowthContent>({
    queryKey,
    queryFn: () => api.get(`/stewardship/growth/${pillar}`).then(response => response.data),
  });
  const save = useMutation({
    mutationFn: (content: Record<string, string>) =>
      api.put<GrowthContent>(`/stewardship/growth/${pillar}`, { content }).then(response => response.data),
    onSuccess: (saved) => {
      client.setQueryData(queryKey, saved);
      setDraft(null);
    },
  });

  const savedContent = data?.content ?? {};
  const content = draft ?? savedContent;
  const section = groups.flatMap(group => group.sections).find(item => item.key === selectedKey) ?? firstSection;
  const value = content[section.key] ?? '';
  const isEdited = (key: string) => (content[key] ?? '') !== (savedContent[key] ?? '');
  const hasChanges = groups.some(group => group.sections.some(item => isEdited(item.key)));
  useDraftNavigationWarning(hasChanges ? 'Discard unsaved reflections?' : null, () => { setDraft(null); save.reset(); });
  if (isLoading) return <LoadingSpinner message={`Loading ${title}...`} />;
  if (error && !hasChanges) return <ErrorMessage message={`Failed to load ${title}`} onRetry={() => { void refetch(); }} />;
  const saveStatus = save.isPending ? 'Saving reflections...' : hasChanges ? 'Unsaved changes' :
    save.isSuccess ? 'Reflections saved.' : data?.updated_at ? 'All changes saved' : 'No unsaved changes';
  return (
    <div className={`growth-pillar ${christian ? 'growth-pillar-christian' : 'growth-pillar-personal'}`}>
      <header className="growth-hero">
        <p className="growth-eyebrow">{christian ? 'Faith & formation' : 'Learning & character'}</p>
        <h1>{title}</h1>
      </header>
      {christian && (
        <aside className="growth-scripture" aria-label="Scripture anchor">
          <p className="growth-eyebrow">Scripture anchor</p>
          <p>Behold, I will do a new thing. It springs out now. Don&apos;t you know it? I will even make a way in the wilderness, and rivers in the desert.</p>
          <strong>Isaiah 43:19 (WEB)</strong>
        </aside>
      )}
      <div className="growth-workspace">
        <nav className="growth-sections" aria-label="Reflection sections">
          {groups.map(group => <section key={group.title}>
            <h2>{group.title}</h2>
            <ul>{group.sections.map(item => <li key={item.key}>
              <button type="button" aria-current={section.key === item.key ? 'true' : undefined}
                aria-controls="growth-editor" onClick={() => setSelectedKey(item.key)}>
                <span>{item.title}</span>
                {isEdited(item.key) ? <small>Edited</small> : savedContent[item.key]?.trim() && <small>Written</small>}
              </button>
            </li>)}</ul>
          </section>)}
        </nav>
        <div className="growth-section-picker">
          <label htmlFor="growth-section-select">Reflection section</label>
          <select id="growth-section-select" value={section.key} onChange={event => setSelectedKey(event.target.value)}>
            {groups.map(group => <optgroup key={group.title} label={group.title}>
              {group.sections.map(item => <option key={item.key} value={item.key}>{item.title}</option>)}
            </optgroup>)}
          </select>
        </div>
        <form id="growth-editor" className="growth-editor" onSubmit={event => {
          event.preventDefault();
          if (hasChanges && !save.isPending) save.mutate(content);
        }}>
          <div className="growth-editor-body">
            <h2><label htmlFor="growth-reflection">{section.title}</label></h2>
            <p id="growth-prompt">{section.prompt}</p>
            <DetailPanel title="Example reflection" trigger="See an example">{() => <>
              <p><strong>Fictional example · {christian ? 'Rule of Life' : 'Growth reflections'}</strong></p>
              <p>{christian
                ? 'I usually rush into Monday. This week I left ten minutes before my first meeting to sit quietly and pray. Next Monday I will try it before opening my inbox.'
                : 'I said yes to an extra task before checking my workload. Next time I will ask when it is due and take five minutes to check my calendar before deciding.'}</p>
            </>}</DetailPanel>
            <textarea id="growth-reflection" aria-describedby="growth-prompt" value={value}
              key={section.key} rows={8} maxLength={5000} disabled={save.isPending} placeholder="Write your reflection here..."
              onChange={event => {
                const nextValue = event.target.value;
                save.reset();
                setDraft(previous => ({ ...(previous ?? savedContent), [section.key]: nextValue }));
              }} />
            {value.length >= 4750 && <small>{value.length.toLocaleString()} / 5,000 characters</small>}
            {save.isError && <ErrorMessage message="Unable to save your reflections. Your edits are still here; please retry." />}
          </div>
          <div className="growth-save">
            <div>
              <span role="status">{saveStatus}</span>
              {data?.updated_at && <small>Last saved: <time dateTime={data.updated_at}>{new Date(data.updated_at).toLocaleString()}</time></small>}
            </div>
            <button type="submit" disabled={!hasChanges || save.isPending}>
              {save.isPending ? 'Saving...' : 'Save reflections'}
            </button>
          </div>
        </form>
      </div>
      <nav className="growth-related" aria-labelledby="growth-related-title">
        <h2 id="growth-related-title">Keep reflecting</h2>
        <div>
          <Link to={`/dashboard/quarterly-audit?pillar=${pillar}`}>
            <strong>{christian ? 'Quarterly Spiritual Audit' : 'Quarterly Growth Audit'}</strong>
            <span>{christian ? 'Pause for the Selah Questions and look back on this season.' : 'Look back on what you learned this quarter.'}</span>
          </Link>
          <Link to={`/dashboard/evidence-of-grace?pillar=${pillar}`}>
            <strong>{christian ? 'Grace Log' : 'Evidence of Grace'}</strong>
            <span>Record moments you want to remember.</span>
          </Link>
        </div>
      </nav>
    </div>
  );
};

export default GrowthPillar;
