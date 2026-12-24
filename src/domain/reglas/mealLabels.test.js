const { joinLabels } = require('./mealLabels');

describe('joinLabels', () => {
  it.each([
    [[], ''],
    [['verdura'], 'verdura'],
    [['desayuno', 'merienda'], 'desayuno y merienda'],
    [['proteína', 'hidrato'], 'proteína e hidrato'],
    [['verdura', 'proteína', 'hidrato'], 'verdura, proteína e hidrato'],
    [['hidrato', 'proteína'], 'hidrato y proteína'],
    [['calcio', 'hierro'], 'calcio y hierro'],
  ])('une %j como "%s"', (labels, expected) => {
    expect(joinLabels(labels)).toBe(expected);
  });
});
