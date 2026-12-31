import { LandingHero } from '@/components/LandingHero';
import { RecentToolsChip } from '@/components/RecentToolsChip';
import { ToolsBox } from '@/components/tools/ToolsBox';
import { LandingSections } from '@/components/landing/LandingSections';

/** The original landing, unchanged. */
export default function ClassicLanding() {
  return (
    <div className="animate-enter flex w-full max-w-full min-w-0 flex-col gap-5 md:gap-10">
      <LandingHero />
      <RecentToolsChip />
      <ToolsBox />
      <LandingSections />
    </div>
  );
}
