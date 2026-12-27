import type { CatalogItem, ComponentKind } from '../contracts';
import { kindSlug } from '../contracts';

/*
 * Catalog ids contain dots (e.g. demo.model.open-8b). The production server does not SPA-rewrite
 * paths that end in something that looks like a file extension, so ids are written into URLs with
 * "~" in place of "." (a character the contract id pattern never uses).
 */
export const idToSlug = (id: string) => id.replace(/\./g, '~');
/** Router params and search params are already decoded; a stray "%" must not throw. */
export const slugToId = (slug: string) => {
  let decoded = slug;
  try {
    decoded = decodeURIComponent(slug);
  } catch {
    /* malformed percent encoding: keep the text as it is, so no catalog item matches */
  }
  return decoded.replace(/~/g, '.');
};

export const kindPath = (kind: ComponentKind) => `/catalog/${kindSlug(kind)}`;
export const itemPath = (item: Pick<CatalogItem, 'id' | 'kind'>) =>
  `${kindPath(item.kind)}/${idToSlug(item.id)}`;
