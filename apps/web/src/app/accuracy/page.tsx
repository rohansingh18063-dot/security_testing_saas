import { PageHeader } from "@/components/PageHeader";
import { WhatIsThisPage } from "@/components/WhatIsThisPage";
import { AccuracyLive } from "@/components/accuracy/AccuracyLive";
import { SyntheticNotice } from "@/components/accuracy/AccuracyTable";

export default function AccuracyPage() {
  return (
    <div className="space-y-6">
      <PageHeader module="security" title="Accuracy of our checks" trail={[{ label: "Security Center", href: "/security" }, { label: "Accuracy" }]} />
      <WhatIsThisPage>
        <p>This page shows how well our own checks did on our own test cases: how many planted problems they found (recall) and how many of their findings were real (precision).</p>
        <p className="mt-1">Each line says how many cases it is based on and gives a range, because a small number of cases cannot pin a figure down. A module with no stored measurement says &quot;Not measured&quot;. Nothing is estimated.</p>
      </WhatIsThisPage>
      <SyntheticNotice />
      <AccuracyLive />
    </div>
  );
}
