import type { TreeNode } from './api';

/** A folder represents its authored overview, with a generated index as fallback. */
export function folderPage(folder: TreeNode): TreeNode | undefined {
  return folder.children?.find(node => node.path === `${folder.path}/overview.md`)
    || folder.children?.find(node => node.path === `${folder.path}/index.md`);
}

export function folderTitle(folder: TreeNode): string {
  const page = folderPage(folder);
  return page?.path.endsWith('/overview.md') ? page.title : folder.title;
}
