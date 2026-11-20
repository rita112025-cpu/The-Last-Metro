/*
 * 關卡資料 — 在 LEVELS 陣列尾端加一個物件即可新增關卡。
 *
 * map：每個字元是一格（每列長度可不同，不足處視為空地）
 *   .  空地
 *   -  東西向直軌        |  南北向直軌        +  十字交叉（直行通過）
 *   r  ┌ 彎（接南、東）   7  ┐ 彎（接南、西）
 *   L  └ 彎（接北、東）   J  ┘ 彎（接北、西）
 *   數字或其他符號：在 switches / junctions 裡定義
 *   大寫字母：月台（在 platforms 定義開口方向）
 *   小寫字母：列車起點（在 trains 定義行進方向；車名＝對應的大寫字母）
 *
 * switches：{ 符號: { states: ['WE', 'WN'], init: 0 } }
 *   每個 state 是一組「連接」，用空白分隔，例如 'WE NS'。
 *   方向：N 北、E 東、S 南、W 西。點擊轉轍器會循環到下一個 state。
 * junctions：固定不動的分歧／匯流軌，例如 { m: 'NE WE' }
 * platforms：{ 'A': 'S' } 表示 A 月台開口朝南（列車須從南邊駛入）
 * trains：{ a: 'E' } 表示 A 車從 a 的位置出發、朝東行駛
 */
(function (root) {
  'use strict';

  const LEVELS = [
    {
      id: 1,
      name: '第一關・轉向',
      hint: '直走會衝出軌道盡頭。在列車離開轉轍器之前點它，把路線切往北邊的 A 月台。',
      map: [
        '....A..',
        '....|..',
        'a---1--',
      ],
      switches: { 1: { states: ['WE', 'WN'], init: 0 } },
      platforms: { A: 'S' },
      trains: { a: 'E' },
    },
    {
      id: 2,
      name: '第二關・共用轉轍器',
      hint: '兩輛車都要通過同一個轉轍器。先讓 B 直行，等它離開後再切換給 A。',
      map: [
        'a-7...A..',
        '..|...|..',
        'b-m---1-B',
      ],
      switches: { 1: { states: ['WE', 'WN'], init: 0 } },
      junctions: { m: 'NE WE' },
      platforms: { A: 'S', B: 'W' },
      trains: { a: 'E', b: 'E' },
    },
    {
      id: 3,
      name: '第三關・單線共用',
      hint: '三輛車從三個方向匯入同一段單線。匯流轉轍器 1 只接通一個方向，列車在上面時切換會出軌；分歧轉轍器 2 決定誰去哪個月台。',
      map: [
        '..a7..C..',
        '...|..|..',
        '...|..|..',
        '.b-1--2-A',
        '...|..|..',
        '...|..|..',
        'c--J..B..',
      ],
      switches: {
        1: { states: ['WE', 'NE', 'SE'], init: 0 },
        2: { states: ['WE', 'WN', 'WS'], init: 0 },
      },
      platforms: { A: 'W', B: 'N', C: 'S' },
      trains: { a: 'E', b: 'E', c: 'E' },
    },
  ];

  if (typeof module !== 'undefined' && module.exports) module.exports = LEVELS;
  else root.METRO_LEVELS = LEVELS;
})(typeof window !== 'undefined' ? window : globalThis);
