import DetailPanel from './DetailPanel';
import type { ReviewPeriod } from '../utils/plannerReview';
import { reviewGuide } from '../utils/reviewWriteup';

export default function ReviewGuideButton({ period }: { period: ReviewPeriod }) {
  const guide = reviewGuide(period);
  return <span className="short-help">
    <DetailPanel title={`${guide.title} guide`} triggerLabel={`How to do the ${period} review`} trigger={<span aria-hidden="true">ⓘ</span>}>
      {() => <>
        <p>{guide.purpose}</p>
        <p><strong>When:</strong> {guide.when}. Record the date you actually did it, even if it was late.</p>
        {period !== 'daily' && <p>Optional opening: Scripture, gratitude, or a reminder of what grounds you.</p>}
        {guide.legend && <><h4>How to mark the scorecard</h4><p>{guide.legend}</p></>}
        {guide.criteria.length > 0 && <ul>{guide.criteria.map(([domain, rule]) =>
          <li key={domain}><strong>{domain}:</strong> {rule}</li>)}</ul>}
        <h4>What to write</h4>
        <dl>{guide.prompts.map(([section, prompt]) => <div key={section}>
          <dt><strong>{section}</strong></dt><dd>{prompt}</dd>
        </div>)}</dl>
        <p><strong>Finish with one decision:</strong> start, stop, continue, or adjust.</p>
      </>}
    </DetailPanel>
  </span>;
}
