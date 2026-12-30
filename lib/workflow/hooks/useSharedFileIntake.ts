import { useEffect, useRef } from 'react';
import { readSharedFlag, takeSharedFiles } from '../../services/SharedFileService';

/**
 * Handles a landing from the Web Share Target (`?shared=` set by public/sw.js).
 * Runs once per page load: removes the query flag (so refresh/back never re-triggers), takes the shared
 * PDF(s) out of the share cache and hands them to the normal upload flow.
 */
export function useSharedFileIntake(
  onFiles: (files: File[]) => void,
  onProblem: (message: string) => void,
): void {
  const handled = useRef(false);
  const onFilesRef = useRef(onFiles);
  const onProblemRef = useRef(onProblem);
  onFilesRef.current = onFiles;
  onProblemRef.current = onProblem;

  useEffect(() => {
    if (handled.current || typeof window === 'undefined') return;
    const flag = readSharedFlag(window.location.search);
    if (!flag) return;
    handled.current = true;

    const params = new URLSearchParams(window.location.search);
    params.delete('shared');
    const query = params.toString();
    window.history.replaceState(
      window.history.state,
      '',
      `${window.location.pathname}${query ? `?${query}` : ''}${window.location.hash}`,
    );

    if (flag === 'none') {
      onProblemRef.current('Only PDF files can be shared into Print Optimizer. Share a PDF and try again.');
      return;
    }
    void takeSharedFiles()
      .then((files) => {
        if (files.length === 0) {
          onProblemRef.current('The shared file could not be received. Please pick it again from inside the tool.');
          return;
        }
        onFilesRef.current(files);
      })
      .catch(() => onProblemRef.current('The shared file could not be received. Please pick it again from inside the tool.'));
  }, []);
}
