// Plain steps for an Outlook rule that forwards site summaries automatically.
export function OutlookRuleSteps({ address }: { address: string }) {
  return (
    <details className="mt-3 rounded-xl border border-paper-line bg-paper-card p-3 text-sm text-ink">
      <summary className="cursor-pointer font-medium">Forward them automatically with an Outlook rule</summary>
      <ol className="mt-2 list-decimal space-y-1.5 pl-5 text-ink-mid">
        <li>In Outlook, open one of your daily site summary emails (e.g. from Scopey).</li>
        <li>
          Click <b>…</b> (More actions) → <b>Rules</b> → <b>Create rule</b>. On the desktop app it&apos;s{" "}
          <b>Home → Rules → Create Rule</b>.
        </li>
        <li>
          Tick <b>From</b> the sender (or <b>Subject contains</b> &ldquo;Daily Summary&rdquo;).
        </li>
        <li>
          Choose the action <b>Forward to</b> and enter <code className="font-mono text-ink">{address}</code>.
        </li>
        <li>Save the rule. Each new summary now arrives in Keldra on its own.</li>
      </ol>
      <p className="mt-2 text-xs text-ink-mid">
        If your company blocks automatic forwarding to outside addresses, forward the email by hand instead. It works the
        same way.
      </p>
    </details>
  );
}
