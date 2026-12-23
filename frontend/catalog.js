function createPhoneCatalog() {
  const apps = [
    ['通讯','<path d="M20.5 11a7.8 7.8 0 0 1-8 8h-1.8l-5 2 1-4a7.8 7.8 0 1 1 13.8-6Z"/><path d="M9 11h.01m3.5 0h.01m3.5 0h.01" stroke-width="2.5"/>'],
    ['日历','<rect x="4" y="5.5" width="16" height="15" rx="3"/><path d="M8 3.5v4m8-4v4m-12 3h16"/><path d="M9 15h.01m6 0h.01" stroke-width="2.5"/>'],
    ['情侣空间','<path d="M20.5 8.8c0 4.1-8.5 9.9-8.5 9.9S3.5 12.9 3.5 8.8A4.4 4.4 0 0 1 12 7.4a4.4 4.4 0 0 1 8.5 1.4Z" fill="currentColor" fill-opacity=".12"/>'],
    ['外卖','<path d="M3 13h18a8.5 8.5 0 0 1-18 0Zm6-3c-1.6-1.6 1.6-2.4 0-4m3 4c-1.6-1.6 1.6-2.4 0-4m3 4c-1.6-1.6 1.6-2.4 0-4"/>'],
    ['查手机','<rect x="6" y="3" width="12" height="18" rx="3"/><circle cx="11.3" cy="10.5" r="2.7"/><path d="m13.2 12.5 1.5 1.5M11 18h2"/>'],
    ['购物','<path d="M5 8.5h14l1 10a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2l1-10Z" fill="currentColor" fill-opacity=".09"/><path d="M9 10V6.5a3 3 0 0 1 6 0V10"/>'],
    ['钱包','<rect x="3" y="5" width="18" height="14" rx="3"/><path d="M3 10h18m-14 5h4"/>'],
    ['备忘录','<rect x="5" y="3.5" width="14" height="17" rx="3"/><path d="M8.5 8h7m-7 4h7m-7 4H13"/>'],
    ['听歌','<circle cx="12" cy="12" r="8.5"/><circle cx="12" cy="12" r="2.5" fill="currentColor" fill-opacity=".17"/><path d="M7 12a5 5 0 0 1 5-5m5 5a5 5 0 0 1-5 5"/>'],
    ['世界书','<path d="M12 6.2a8.5 8.5 0 0 0-8-1v13a8.5 8.5 0 0 1 8 1 8.5 8.5 0 0 1 8-1v-13a8.5 8.5 0 0 0-8 1Zm0 0v13"/>'],
    ['阅读','<rect x="5" y="3" width="14" height="18" rx="2"/><path d="M8 3v18m3-12h5m-5 4h5"/>'],
    ['游戏大厅','<path d="M7.5 7h9c2.8 0 4.1 2.6 4.6 6.3.4 3.1-1 4.5-3.1 3.1l-2-1.9H8l-2 1.9c-2.1 1.4-3.5 0-3.1-3.1C3.4 9.6 4.7 7 7.5 7Z"/><path d="M6.6 11.5h4m-2-2v4m7.2-2.6h.01m2 1.4h.01"/>'],
    ['X 论坛','<path d="M5 5l14 14M19 5 5 19"/><path d="M4 20h16" stroke-opacity=".22"/>'],
    ['玩具','<path d="M11 4l1.6 5.4L18 11l-5.4 1.6L11 18l-1.6-5.4L4 11l5.4-1.6L11 4Zm7 10 1 2.5 2.5 1L19 18.5 18 21l-1-2.5-2.5-1 2.5-1L18 14Z" fill="currentColor" fill-opacity=".12"/>']
  ];
  const extras=[
    ['图片','图片','Photo','image'],['拍摄','拍摄','Camera','camera'],['语音通话','通话','Call','extraPhone'],
    ['送礼','送礼','Gift','extraGift'],['转账','转账','Transfer','⇄'],
    ['发起游戏','游戏','Game','extraGame'],['一起听歌','听歌','Listen','♫'],['商品推荐','推荐','Picks','extraPicks'],
    ['表情包','表情','Stickers','☺'],['位置','位置','Location','extraPin'],['文件','文件','File','extraFolder'],['玩具','玩具','Toys','extraToys']
  ];
  const colors=[['炭黑','#18181B'],['钴蓝','#2255F1'],['靛紫','#5856D6'],['森绿','#2E8B57'],['珊瑚','#E1495E']];
  const optionGroups={
    replies:[['replies0','热梗辅助'],['replies1','拟真的短讯对话'],['replies2','RP 拆气泡']],
    // Keys stay stable per switch; the retired schedule switch (behavior3) is intentionally absent
    // so existing saves keep their stored values for the remaining switches.
    behavior:[['behavior0','唤起回忆'],['behavior1','主动写入回忆'],['behavior2','时间感知'],
      ['behavior4','允许发起 App 功能'],['behavior5','天气功能'],['behavior6','自主换头像'],
      ['behavior7','分享歌曲热评'],['behavior8','AI 表情回应']]
  };
  return {apps,extras,colors,optionGroups};
}
