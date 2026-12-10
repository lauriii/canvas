import { useEffect, useMemo, useState } from 'react';
import {
  MagnifyingGlassIcon,
  TrashIcon,
  UploadIcon,
} from '@radix-ui/react-icons';
import { Button, Flex, Spinner, Text, TextField } from '@radix-ui/themes';

import Dialog from '@/components/Dialog';
import FontFamiliesList from '@/features/brandKit/components/FontFamiliesList';
import {
  groupFontsByFamily,
  normalizeFontFamilyName,
} from '@/features/brandKit/fontCss';
import { useBrandKitFonts } from '@/features/brandKit/hooks/useBrandKitFonts';
import { useBrandKitFontSelection } from '@/features/brandKit/hooks/useBrandKitFontSelection';
import { useFontUpload } from '@/features/brandKit/hooks/useFontUpload';
import {
  getAxisSettingValue,
  readStoredAxisSelections,
  syncFontDefaultsFromAxisSettings,
  writeStoredAxisSelections,
} from '@/features/brandKit/variableFontState';
import { BuildEmptyState, LoadError } from '@/features/build/BuildSectionPage';

import type { FormEvent } from 'react';
import type {
  AssetLibraryFont,
  AssetLibraryFontAxis,
} from '@/types/CodeComponent';

import deleteStyles from '@/features/brandKit/components/DeleteColorDialog.module.css';

const BrandKitFontsSection = () => {
  const [searchTerm, setSearchTerm] = useState('');
  // The family whose deletion is being confirmed.
  const [familyToDelete, setFamilyToDelete] = useState<string | null>(null);
  const {
    errorMessage: fontsErrorMessage,
    fonts,
    isLoading,
    isSaving,
    saveFonts,
    setFonts,
  } = useBrandKitFonts();
  const allGroupedFonts = useMemo(() => groupFontsByFamily(fonts), [fonts]);
  const groupedFonts = useMemo(
    () =>
      searchTerm
        ? allGroupedFonts.filter((fontGroup) =>
            fontGroup.family.toLowerCase().includes(searchTerm.toLowerCase()),
          )
        : allGroupedFonts,
    [allGroupedFonts, searchTerm],
  );
  const {
    copiedSnippetId,
    copySnippet,
    familyDraft,
    openFamily,
    selectedFont,
    selectFont,
    setFamilyDraft,
    setOpenFamily,
  } = useBrandKitFontSelection(groupedFonts);

  const {
    acceptedFileTypes,
    errorMessage: uploadErrorMessage,
    fileInputRef,
    handleAddVariantClick,
    handleFilesSelected,
    handleUploadClick,
    isUploading,
  } = useFontUpload({
    fonts,
    onFontUploaded: selectFont,
    saveFonts,
  });

  const isBusy = isUploading || isSaving;
  const errorMessage = uploadErrorMessage ?? fontsErrorMessage;

  useEffect(() => {
    if (!isBusy) {
      return;
    }

    const handleBeforeUnload = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = '';
    };

    window.addEventListener('beforeunload', handleBeforeUnload);
    return () => {
      window.removeEventListener('beforeunload', handleBeforeUnload);
    };
  }, [isBusy]);

  const handleWeightChange = (fontId: string, value: string) => {
    setFonts((currentFonts) =>
      currentFonts.map((font) =>
        font.id === fontId ? { ...font, weight: value } : font,
      ),
    );
  };

  const handleFamilyCommit = async (currentFamily: string) => {
    const nextFamily = familyDraft.trim() || 'New font';
    setFamilyDraft(nextFamily);
    if (nextFamily === currentFamily) {
      return;
    }

    const nextFonts = fonts.map((font) =>
      font.family === currentFamily ? { ...font, family: nextFamily } : font,
    );
    await saveFonts(nextFonts);
    setOpenFamily(nextFamily);
  };

  const handleWeightCommit = async (fontId: string) => {
    const nextFonts = fonts.map((font) =>
      font.id === fontId
        ? {
            ...font,
            weight: font.weight.trim() || '400',
          }
        : font,
    );

    await saveFonts(nextFonts);
  };

  const handleStyleChange = async (fontId: string, style: string) => {
    const nextFonts = fonts.map((font) =>
      font.id === fontId
        ? { ...font, style: style as AssetLibraryFont['style'] }
        : font,
    );

    await saveFonts(nextFonts);
  };

  const handleAxisSettingChange = (
    fontId: string,
    axis: AssetLibraryFontAxis,
    value: string,
  ) => {
    const nextValue = Number.parseFloat(value);
    if (Number.isNaN(nextValue)) {
      return;
    }

    setFonts((currentFonts) =>
      currentFonts.map((font) => {
        if (font.id !== fontId) {
          return font;
        }

        const nextAxisSettings = (font.axes ?? []).map((existingAxis) => ({
          tag: existingAxis.tag,
          value:
            existingAxis.tag === axis.tag
              ? nextValue
              : getAxisSettingValue(font, existingAxis),
        }));

        const nextStoredAxisSelections = readStoredAxisSelections();
        nextStoredAxisSelections[fontId] = nextAxisSettings;
        writeStoredAxisSelections(nextStoredAxisSelections);

        return syncFontDefaultsFromAxisSettings(font, nextAxisSettings);
      }),
    );
  };

  const handleAxisSettingCommit = async (fontId: string) => {
    const nextFonts = fonts.map((font) => {
      if (font.id !== fontId || !font.axes) {
        return font;
      }

      const nextAxisSettings = font.axes.map((axis) => {
        const currentValue = getAxisSettingValue(font, axis);
        const clampedValue = Math.min(
          axis.max,
          Math.max(axis.min, currentValue),
        );

        return {
          tag: axis.tag,
          value: clampedValue,
        };
      });

      const nextStoredAxisSelections = readStoredAxisSelections();
      nextStoredAxisSelections[fontId] = nextAxisSettings;
      writeStoredAxisSelections(nextStoredAxisSelections);

      return syncFontDefaultsFromAxisSettings(font, nextAxisSettings);
    });

    await saveFonts(nextFonts);
  };

  const handleRemoveFamily = async (family: string) => {
    const nextFonts = fonts.filter(
      (font) => normalizeFontFamilyName(font) !== family,
    );
    if (openFamily === family) {
      setOpenFamily(null);
    }
    await saveFonts(nextFonts);
  };

  const familyFileCount = fonts.filter(
    (font) => normalizeFontFamilyName(font) === familyToDelete,
  ).length;

  const handleRemoveFont = async (fontId: string) => {
    const nextFonts = fonts.filter((font) => font.id !== fontId);
    if (
      openFamily &&
      !nextFonts.some((font) => normalizeFontFamilyName(font) === openFamily)
    ) {
      setOpenFamily(null);
    }
    await saveFonts(nextFonts);
  };

  if (isLoading) {
    return (
      <Flex width="100%" justify="center" py="6">
        <Spinner />
      </Flex>
    );
  }

  return (
    <Flex direction="column">
      {/* Same shape as the colors tab's header: search, then the one action. */}
      <Flex direction="row" gap="2" mb="3">
        <form
          style={{ flexGrow: '1' }}
          onSubmit={(event: FormEvent<HTMLFormElement>) => {
            event.preventDefault();
          }}
        >
          <TextField.Root
            autoComplete="off"
            placeholder="Search fonts…"
            aria-label="Search fonts"
            size="2"
            value={searchTerm}
            onChange={(event) => setSearchTerm(event.target.value)}
          >
            <TextField.Slot>
              <MagnifyingGlassIcon aria-hidden />
            </TextField.Slot>
          </TextField.Root>
        </form>
        {/* The file chooser is a dialog. */}
        <Button
          size="2"
          variant="soft"
          onClick={handleUploadClick}
          disabled={isBusy}
          data-testid="canvas-brand-kit-upload-font-button"
        >
          <UploadIcon aria-hidden />
          Upload…
        </Button>
        <input
          ref={fileInputRef}
          type="file"
          hidden
          multiple
          accept={acceptedFileTypes}
          onChange={(event) => void handleFilesSelected(event)}
        />
      </Flex>

      {errorMessage && <LoadError message={errorMessage} />}

      {groupedFonts.length === 0 &&
        !errorMessage &&
        (searchTerm ? (
          <Text as="p" size="2" color="gray" my="4">
            No fonts match.
          </Text>
        ) : (
          <BuildEmptyState
            compact
            title="No fonts yet"
            description="Upload font files to use them on the site."
            action={
              <Button
                size="2"
                variant="soft"
                onClick={handleUploadClick}
                disabled={isBusy}
              >
                Upload…
              </Button>
            }
          />
        ))}

      {groupedFonts.length > 0 && (
        <FontFamiliesList
          copiedSnippetId={copiedSnippetId}
          familyDraft={familyDraft}
          groupedFonts={groupedFonts}
          isBusy={isBusy}
          onAddVariantClick={handleAddVariantClick}
          onAxisSettingChange={handleAxisSettingChange}
          onAxisSettingCommit={handleAxisSettingCommit}
          onCopySnippet={copySnippet}
          onFamilyCommit={handleFamilyCommit}
          onOpenFamilyChange={setOpenFamily}
          onDeleteFamily={setFamilyToDelete}
          onRemoveFont={handleRemoveFont}
          onSelectFont={selectFont}
          onSetFamilyDraft={setFamilyDraft}
          onStyleChange={handleStyleChange}
          onWeightChange={handleWeightChange}
          onWeightCommit={handleWeightCommit}
          openFamily={openFamily}
          selectedFont={selectedFont}
        />
      )}

      {/* As a color's deletion: a confirmation, then saved as a draft. */}
      <Dialog
        width="320px"
        open={familyToDelete !== null}
        onOpenChange={(open) => !open && setFamilyToDelete(null)}
        title={
          <>
            <TrashIcon className={deleteStyles.titleIcon} />
            Delete font
          </>
        }
        description={
          <>
            Delete <b>{familyToDelete}</b>
            {familyFileCount > 1 && ` and its ${familyFileCount} font files`}?
            The deletion publishes with your other changes.
          </>
        }
        footer={{
          cancelText: 'Cancel',
          confirmText: 'Delete',
          onConfirm: () => {
            const family = familyToDelete;
            setFamilyToDelete(null);
            if (family) {
              void handleRemoveFamily(family);
            }
          },
          isConfirmDisabled: isBusy,
          isDanger: true,
        }}
      />
    </Flex>
  );
};

export default BrandKitFontsSection;
