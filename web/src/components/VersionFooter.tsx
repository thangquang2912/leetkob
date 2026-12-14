import { useEffect, useState } from 'react';
import { getVersion } from '../services/versionService';
import type { VersionInfoDto } from '../types/api';

// Shows which release is serving the page, so a marker can match it against the pa5 tag.
export function VersionFooter() {
  const [version, setVersion] = useState<VersionInfoDto | null>(null);

  useEffect(() => {
    let active = true;
    getVersion()
      .then((info) => {
        if (active) setVersion(info);
      })
      .catch(() => {
        if (active) setVersion(null);
      });
    return () => {
      active = false;
    };
  }, []);

  return (
    <footer className="app-footer">
      <span>LeeTKOB</span>
      <span aria-hidden="true">·</span>
      <a href="/version" title={version?.commit ?? 'version unavailable'}>
        {version ? `commit ${version.shortCommit}` : 'commit unknown'}
      </a>
      {version?.tag ? (
        <>
          <span aria-hidden="true">·</span>
          <span>tag {version.tag}</span>
        </>
      ) : null}
    </footer>
  );
}
