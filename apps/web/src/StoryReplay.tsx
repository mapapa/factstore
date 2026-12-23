import { Chrono, type TimelineItem } from 'react-chrono';
import 'react-chrono/dist/style.css';

export default function StoryReplay({ items }: { items: TimelineItem[] }) {
  return (
    <Chrono
      items={items}
      mode="horizontal"
      layout={{ timelineHeight: 300 }}
      content={{ allowHTML: false }}
      interaction={{ autoScroll: false }}
      animation={{
        slideshow: {
          enabled: items.length > 1,
          duration: 3000,
          showOverallProgress: true,
        },
      }}
      theme={{ primary: '#5b61d6', secondary: '#eef0ff' }}
    />
  );
}
