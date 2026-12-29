"use client";

import { LEGAL_LINKS } from "../lib/legal";
import { L } from "../lib/i18n";

// The four policy links in one line, used by the footer, the sign-in page, the agreement and next to
// «Sign in with Google».
export default function LegalLinks({ style, sep = " · ", only }) {
  const links = only ? LEGAL_LINKS.filter((x) => only.includes(x.key)) : LEGAL_LINKS;
  return (
    <span style={style}>
      {links.map((x, i) => (
        <span key={x.key}>
          {i > 0 && sep}
          <a href={x.href} target="_blank" rel="noopener noreferrer" style={{ color: "inherit", textDecoration: "underline" }}>
            {L(x.label)}
          </a>
        </span>
      ))}
    </span>
  );
}
