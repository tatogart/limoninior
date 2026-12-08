export const CHECKMARK_LEVELS = [
  {name:'Деревянная',days:0,color:'#97613f'},
  {name:'Каменная',days:3,color:'#626e7a'},
  {name:'Серебряная',days:7,color:'#6e8198'},
  {name:'Золотая',days:14,color:'#966100'},
  {name:'Алмазная',days:30,color:'#087e98'},
];

export function checkmarkProgress(user, time) {
  const accountDays = Math.max(0, Math.floor((time - user.created_at) / 86_400_000));
  const level = Math.min(CHECKMARK_LEVELS.length, Math.max(0, Number(user.tap_check_level) || 0));
  return {level, accountDays, canUpgrade:level < CHECKMARK_LEVELS.length && accountDays >= CHECKMARK_LEVELS[level].days};
}
