import ConvertPatternDialog from '@/features/pattern/ConvertPatternDialog';
import DeletePatternDialog from '@/features/pattern/DeletePatternDialog';
import RenamePatternDialog from '@/features/pattern/RenamePatternDialog';
import SavePatternDialog from '@/features/pattern/SavePatternDialog';

const PatternDialogs = () => {
  return (
    <>
      <SavePatternDialog />
      <SavePatternDialog mode="component" />
      <RenamePatternDialog />
      <DeletePatternDialog />
      <ConvertPatternDialog />
    </>
  );
};

export default PatternDialogs;
