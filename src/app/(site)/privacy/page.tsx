import type { Metadata } from "next";
import { pageMeta } from "@/lib/site";
import { ProsePage } from "@/components/prose";
import { ForgetVisit } from "@/components/SinceLastVisit";

export const metadata: Metadata = pageMeta({ title: "Privacy", description: "What Security Threat Pulse collects about visitors. Very little.", path: "/privacy" });

export default function Privacy() {
  return (
    <ProsePage title="Privacy" intro="We collect very little. A lawyer has not reviewed this draft.">
      <section>
        <h2>What we collect</h2>
        <ul>
          <li>No accounts and no sign-up.</li>
          <li>No advertising or tracking cookies, and no third-party analytics at this time.</li>
          <li>Our host keeps standard server logs, such as IP address, page and time. These are used to run and protect the site.</li>
        </ul>
      </section>
      <section>
        <h2>The one cookie</h2>
        <p>If you pick the dark or grey theme in the footer, we store that choice in a cookie named stp-theme for one year. It holds no personal data.</p>
      </section>
      <section>
        <h2>Saved in your browser</h2>
        <p>Your browser keeps these itself. We have no copy.</p>
        <ul>
          <li>The vendors you tick, until you press Clear on the vendors page. That list is also part of the page address, so it can appear in server logs.</li>
          <li>
            For the home page comparison: which flaws were listed, their verdict and evidence state, and when you visited. Only your latest visit and the one before are
            kept, until you choose Forget my visit or clear this site&apos;s data. Forget my visit removes them and keeps only a count of how often it was used, so that a
            tab still loading cannot save them again. The count does not identify you and is never sent to us.
          </li>
        </ul>
        <ForgetVisit />
      </section>
      <section>
        <h2>Fonts</h2>
        <p>Fonts are served from this site. Your browser does not contact a font provider.</p>
      </section>
      <section>
        <h2>Sharing</h2>
        <p>We do not sell visitor data. If we add analytics later, we will update this page first and choose a tool that does not track you across sites.</p>
      </section>
      <section>
        <h2>Contact</h2>
        <p>Questions or requests: jp@jessepike.dev.</p>
      </section>
    </ProsePage>
  );
}
