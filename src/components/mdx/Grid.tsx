/**
 * Grid / GridItem — simple 12-column layout, modeled after Material UI's
 * Grid convention. No responsive breakpoints; one viewport, one number.
 *
 *   <Grid>
 *     <GridItem span={6}>Left half</GridItem>
 *     <GridItem span={6}>Right half</GridItem>
 *   </Grid>
 *
 *   <Grid gap={6}>
 *     <GridItem span={4}>Sidebar</GridItem>
 *     <GridItem span={8}>Main</GridItem>
 *   </Grid>
 */

type GridGap = 2 | 3 | 4 | 6 | 8;
type GridSpan = 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9 | 10 | 11 | 12;

interface GridProps {
  children?: React.ReactNode;
  gap?: GridGap;
}

interface GridItemProps {
  span?: GridSpan;
  children?: React.ReactNode;
}

const GAP_CLASS: Record<GridGap, string> = {
  2: "gap-2",
  3: "gap-3",
  4: "gap-4",
  6: "gap-6",
  8: "gap-8",
};

const SPAN_CLASS: Record<GridSpan, string> = {
  1: "col-span-1",
  2: "col-span-2",
  3: "col-span-3",
  4: "col-span-4",
  5: "col-span-5",
  6: "col-span-6",
  7: "col-span-7",
  8: "col-span-8",
  9: "col-span-9",
  10: "col-span-10",
  11: "col-span-11",
  12: "col-span-12",
};

export function Grid({ children, gap = 4 }: GridProps) {
  return (
    <div className={`my-3 grid grid-cols-12 ${GAP_CLASS[gap]}`}>{children}</div>
  );
}

export function GridItem({ span = 12, children }: GridItemProps) {
  return <div className={SPAN_CLASS[span]}>{children}</div>;
}
