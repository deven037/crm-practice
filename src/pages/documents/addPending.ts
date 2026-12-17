import { listDocs, uploadDoc } from './docApi';
import { DocModule, guessCategory, problemWith, shouldShrink } from './docLogic';
import { shrinkPhoto } from './shrink';

/**
 * Adds files picked on a form (a new ticket's "Add a statement, screenshot or form") to the
 * record's Documents once the record is saved. Returns the messages for files that did not go up.
 */
export async function addPendingFiles(module: DocModule, recordId: string, files: File[]): Promise<string[]> {
  const failed: string[] = [];
  let info;
  try {
    info = await listDocs(module, recordId);
  } catch (e) {
    return [(e as Error).message];
  }
  if (!info.canAdd) return ['The record was saved, but you can’t add files to it.'];
  let free = info.freeBytes;
  for (const file of files) {
    let body: Blob = file;
    let name = file.name;
    let was = 0;
    if (shouldShrink(file, info.settings)) {
      const small = await shrinkPhoto(file);
      if (small) { body = small.blob; name = small.name; was = file.size; }
    }
    const problem = problemWith({ name, size: body.size }, info.settings, free);
    if (problem) { failed.push(problem); continue; }
    try {
      const res = await uploadDoc({ module, recordId }, body, name, guessCategory(file.name, info.settings.categories), () => {}, was).done;
      free = res.freeBytes;
    } catch (e) {
      failed.push((e as Error).message);
    }
  }
  return failed;
}
