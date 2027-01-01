/** Get At: the item at an index, counting back from the end when negative. Throws past either end. */
export const getAt = <T>(list: readonly T[], index: number): T => {
  const item = list.at(index);
  if (item === undefined) {
    throw new RangeError(`No item at ${index} in a list of ${list.length}`);
  }

  return item;
};
