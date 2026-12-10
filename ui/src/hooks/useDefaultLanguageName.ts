import { useAppSelector } from '@/app/hooks';
import { selectTranslations } from '@/features/layout/layoutModelSlice';
import { getLanguages } from '@/utils/drupal-globals';

/**
 * The name of the edited entity's default language, for notices that send the
 * user there, for example to change what all translations share.
 *
 * @return The language's name, its code when the site does not list it, or
 *   "the default language" when the layout API names no translations.
 */
export function useDefaultLanguageName(): string {
  const translations = useAppSelector(selectTranslations);
  // The layout API lists the default language first.
  const defaultLangcode = translations?.available?.[0];
  if (!defaultLangcode) {
    return 'the default language';
  }
  return (
    getLanguages().find((candidate) => candidate.id === defaultLangcode)
      ?.name ?? defaultLangcode
  );
}

export default useDefaultLanguageName;
