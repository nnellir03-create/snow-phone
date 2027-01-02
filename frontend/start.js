/* global createPersistence,createUi,createRoute,createLedger,createModelSettings,
  createChatPlayback,createForum,createChatJobs,createMusicLibrary,createPlayer,
  createConversation,createGames,createHome,createModelRequests,createToolBinding,
  createAppReads,createDailyWork,createCharacters,createSpeech,createAccountSettings,
  createActivity,createRecording,createSchedule,createDreamPlants,createDreamScene,createDreamGarden,createPhoneAccess,createImages,
  createChatHistory,createChatSparks,createTogether,createInvitations,createReader,createTrail,createShopping,
  createInspection,createDelivery,createGiftTools,createListening,createAppTools,
  createTurnActions,createMusicShare,createMusicView,createVoiceSettings,createCalendar,
  createHabits,createRelationships,createDesktopNotes,createDiary,createPrivateActions,
  createIdentity,createBubbles,createCoupleTools,createWithdrawals,createPersona,
  createTaskRecovery,createReplyContext,createReplyDraft,createPrivateReply,createReplyMedia,createMessageActions,createMoments,
  createSense,createPreferences,createWakeSettings,createBilling,createNotifications,createWeather,
  createImageSettings,createLayoutGestures,createMusicAccount,createNotes,createToys,
  createForumTools,createForumPosts,createWorldbook,createAppearance,createControls,
  createMomentActions,createPressEvents,createClicks,createChatGifts,createCalls,
  createChatExtras,createInputEvents,createForms,createDesktopGestures,createHistory,
  createAccountContact,createChatClicks,createHomeActions,createInstall,createChatSubmit,
  createPhoneDock,createDesktopVideo,createDeviceStyle,createSettingsPages,createPageHTML,createAppScreen,
  createRender,createNavigation,createTimedWork,createMemoryPreview,SnowPhoneLegacyStore */
// Compose one page after storage is ready. Forward callbacks break cycles without loading a second instance.
function startSnowPhone({legacyStore,phoneDialogs,takeInstallPrompt}){
  // The first render and navigation occur only after all features have been composed.
  function render(){display.render();syncPhoneBack();}
  let navigationId=0;
  function go(target,id,source){
    const attempt=++navigationId;
    view.removeAttribute('aria-busy');
    const inspection=target==='查手机'&&legacyStore.needsInspection?.();
    if(!inspection&&(target!=='chat'||!legacyStore.needsConversation?.(id)))return navigation.go(target,id,source);
    const session=globalThis.snowAccount?.signal;
    view.setAttribute('aria-busy','true');
    const active=()=>attempt===navigationId&&!session?.aborted;
    return (inspection?pageWrites.openInspection(active):pageWrites.openConversation(id,active)).then(()=>{
      if(attempt===navigationId&&!session?.aborted)navigation.go(target,id,source);
    }).catch(error=>{
      if(attempt===navigationId&&!session?.aborted)reportSaveFailure(error);
    }).finally(()=>{if(attempt===navigationId)view.removeAttribute('aria-busy');});
  }
  function openPage(target){navigationId++;view.removeAttribute('aria-busy');return navigation.openPage(target);}
  function navigateBack(){navigationId++;view.removeAttribute('aria-busy');return navigation.navigateBack();}
  function returnToMusicChat(){return navigation.returnToMusicChat();}

  const pageWrites=createPersistence({legacyStore,phoneDialogs,legacy:SnowPhoneLegacyStore,role:(...args)=>role(...args),
    localDay:(...args)=>localDay(...args),dailyChange:(...args)=>dailyChange(...args),
    dailyHistory:(...args)=>dailyHistory(...args),
    withDailyEntry:(...args)=>withDailyEntry(...args),
    syncChatWithdrawals:(...args)=>syncChatWithdrawals(...args),
    voiceAddressText:(zh,en)=>voiceAddressText(zh,en),
    retireHearts:()=>retireHearts(),
    finishMusicShare:(...args)=>finishMusicShare(...args),
    forumText:(...args)=>forumText(...args)},{
    get ui(){return ui},get modelRequestsApi(){return modelRequestsApi}});
  const {reportSaveFailure,changeRolePermission,save,saveState,walletRollback,saveRecoveredTask,
    commitAppToolFields,initWallet,fields,removeDesktopPlan}=pageWrites;
  const ui=createUi({phoneDialogs,legacyStore,state:fields('settings'),
    modelClient:(...args)=>modelClient(...args)});
  const {voiceAddressText,apps,extras,colors,optionGroups,permissionNames,systemLanguages,systemLocale,
    standardFontSize,systemFontSize,systemEnglish,systemText,localizeUI,syncLanguage,
    showTemporaryDialog,view,dock,esc,pic,name,cachedPictures,avatar,button,backIcon,heading,
    headingAction,infoBubble,menuKey,roleMenu,localDay,sampleLocalTime,peekClock,paintClock,
    archiveClock,accountWork,accountMode,field,downloadBlob,uiIcon,uuid}=ui;
  const route=createRoute({state:fields('roles')});
  const {historyStack,role,memoryHistory,discardParent}=route;
  const accountLedger=createLedger({phoneDialogs,legacyStore,initWallet,state:fields('','wallet'),pageWrites,
    reportSaveFailure,systemLocale,systemText,route,view,esc,heading,save,localDay,
    walletRollback,uiIcon,voiceAddressText,
    render});
  const {walletMonth,walletScreen,selectWalletTab,settleWalletRecord,walletBalance,walletMoney,
    openedAt,openingDate,runWalletTask,syncWalletSalary,walletDebit,walletPaymentInfo,
    walletPaymentError,openWallet}=accountLedger;
  const modelSettingsApi=createModelSettings({phoneDialogs,systemLocale,systemText,route,view,esc,heading,headingAction,field,
    modelClient:(...args)=>modelClient(...args),
    textRequestFailure:(...args)=>textRequestFailure(...args),
    submitBudget:(...args)=>submitBudget(...args),
    voiceModelFields:(...args)=>voiceModelFields(...args),
    voiceAddressText,
    voiceModelBody:(...args)=>voiceModelBody(...args),
    imageModelFields:(...args)=>imageModelFields(...args),
    imageModelBody:(...args)=>imageModelBody(...args),render},{
    get accountSettingsApi(){return accountSettingsApi}});
  const {enterModelPage,hasParameterDraft,leaveParameters,backModelPanel,
    coreGenerationKeys,coreModelRequest,voiceAPI,imageAPI,textPanel,voicePanel,imagePanel,
    modelPanels,loadModels,modelPage,coreModelAction,editCoreParameter,
    submitConfiguration}=modelSettingsApi;
  const chatPlaybackApi=createChatPlayback({state:fields('settings messages'),route,view,cachedPictures,
    chatTimeline:(...args)=>chatTimeline(...args),
    chatStagedBubbles:(...args)=>chatStagedBubbles(...args),
    chatJobStatus:(...args)=>chatJobStatus(...args),
    playMessageVoice:(...args)=>playMessageVoice(...args),render},{
    get speechPlayer(){return speechPlayer},get chatJobs(){return chatJobs}});
  const {stopStalePlayback,
    chatPresentation,chatThreadContent,refreshChatThread,displayChatMessage,withdrawalNotice,
    presentChatReplies,renderChatReply,playCompletedVoice}=chatPlaybackApi;
  const forum=createForum({phoneDialogs,state:fields('user roles settings messages','forum'),systemLocale,
    showTemporaryDialog,route,view,esc,pic,name,cachedPictures,avatar,headingAction,save,
    requestGlobalText:(...args)=>requestGlobalText(...args),
    textPersona:(...args)=>textPersona(...args),
    characterPersona:(...args)=>characterPersona(...args),
    compactAppImage:(...args)=>compactAppImage(...args),uiIcon,
    stickerImportHint:(...args)=>stickerImportHint(...args),
    shareContacts:(...args)=>shareContacts(...args),
    reportForumRequestFailure:(...args)=>reportForumRequestFailure(...args),
    forumWorldbookMessages:(...args)=>forumWorldbookMessages(...args),
    generateForumPosts:(...args)=>generateForumPosts(...args),
    worldbookContext:(...args)=>worldbookContext(...args),render,
    go,uuid,readImage:(...args)=>readImage(...args)},{
    get chatJobsApi(){return chatJobsApi}});
  const {inputForum,resetForum,
    forumText,forumActive,forumView,forumPeople,createForumData,forumData,saveForum,
    forumPerson,forumEngagement,forumRanges,forumCountries,forumPreferences,forumScreen,
    redrawForum,forumBack,deleteForumPost,showForumDelete,submitForum,clickForum}=forum;
  const chatJobsApi=createChatJobs({pic,state:fields('settings messages'),systemLocale,systemText,route,view,esc,
    messages:(...args)=>messages(...args),
    eligibleChatContext:(...args)=>eligibleChatContext(...args),accountMode,
    messageQuotes:(...args)=>messageQuotes(...args),
    draftQuotes:(...args)=>draftQuotes(...args),updateQuotes:(...args)=>updateQuotes(...args),
    chatPresentation,chatPlaybackApi,
    replyToPrivateMessage:(...args)=>replyToPrivateMessage(...args),uiIcon,
    voiceAddressText,uuid});
  const {pending,chatJobs,chatResults,avatarAttempts,avatarChangeEnabled,cancelAvatarChanges,
    chatStaged,chatDeliveryStatus,chatStagedBubbles,stageChatText,chatReplyLanguages,
    changedChatApps,stopChatJob,rememberChatFailure,chatResult,retryChat,chatJobStatus}=chatJobsApi;
  const musicLibraryApi=createMusicLibrary({systemText,view,musicTracks:(...args)=>musicTracks(...args),
    updateMusicStatus:(...args)=>updateMusicStatus(...args)},{
    get player(){return player},get musicViewApi(){return musicViewApi}});
  const {likeUpdates,remoteMusic,musicOnline,musicAPI,loadLikedSongs,updateMusicLike,
    toggleMusicLike}=musicLibraryApi;
  const player=createPlayer({state:fields('roles user messages','musicImport'),apps,systemText,route,view,esc,name,
    avatar,backIcon,save,musicInvitePresentation:(...args)=>musicInvitePresentation(...args),
    voiceAddressText,
    renderMusicFloat:(...args)=>renderMusicFloat(...args),remoteMusic,musicOnline,musicAPI,
    toggleMusicLike,updateMusicLike,musicCardTrack:(...args)=>musicCardTrack(...args),
    openMusicPanel:(...args)=>openMusicPanel(...args),
    updateRangeProgress:(...args)=>updateRangeProgress(...args),
    render,go,
    returnToMusicChat},{
    get musicViewApi(){return musicViewApi},get musicShareApi(){return musicShareApi}});
  const {switchMusicPage,minimizeMusic,isMusicPartner,rebindMusicCards,
    musicModes,musicCover,musicFiles,musicTracks,musicCommentReads,getNeteaseSong,
    applyNeteaseLyrics,musicIcon,musicPlayer,playMusicCard,
    stopMusic,updateMusic,musicAction,performMusicAction,updateMusicStatus,importMusic,
    clickPlayer}=player;
  const {visibleInChat,messages,eligibleChatContext,modelConversation,chat,acceptHeart,syncHearts,heartSettings,retireHearts}=createConversation({accountMode,view,legacyStore,state:fields('shopping messages callHistory settings'),extras,systemLocale,systemText,
    route,pending,esc,role,name,avatar,backIcon,menuKey,
    draftQuotesHTML:(...args)=>draftQuotesHTML(...args),
    chatInsights:(...args)=>chatInsights(...args),
    chatTimeline:(...args)=>chatTimeline(...args),chatThreadContent,uiIcon,
    sttMicIcon:(...args)=>sttMicIcon(...args),
    isSelfShopOrder:(...args)=>isSelfShopOrder(...args)});
  const {barPending,amber}=createGames({state:fields('roles user settings','messages'),systemLocale,route,view,name,messages,save,
    sampleLocalTime,accountMode,modelClient:(...args)=>modelClient(...args),
    sceneBinding:(...args)=>sceneBinding(...args),
    recordSceneUsage:(...args)=>recordSceneUsage(...args),chatReplyLanguages,
    chatPersona:(...args)=>chatPersona(...args),render,
    go,navigateBack,uuid});
  const desktopVideo=createDesktopVideo({view,phoneDialogs,systemLocale,render,onFirstSave(){
    // Video is device-local. An absent preference already means page one.
  }});
  const desktopUi=createHome({phoneDialogs,desktopVideo,
    state:fields('settings roles coupleDesktopRoleId messages user desktopNotes desktopNotePlan','cards desktopPageCount appOrder desktopLayoutVersion appIconStyles'),
    apps,systemLocale,systemText,view,esc,role,name,avatar,button,heading,visibleInChat,save,
    localDay,peekClock,accountMode,habitButton:(...args)=>habitButton(...args),
    activePartner:(...args)=>activePartner(...args),
    daysTogether:(...args)=>daysTogether(...args),
    desktopNotePreview:(...args)=>desktopNotePreview(...args),
    refreshPlannedDesktopNote:(...args)=>refreshPlannedDesktopNote(...args),
    quoteText:(...args)=>quoteText(...args),uiIcon,
    voiceAddressText,
    gardenText:(...args)=>gardenText(...args),
    refreshDailyInvitation:(...args)=>refreshDailyInvitation(...args),
    hideDesktopIconEdit:(...args)=>hideDesktopIconEdit(...args),
    shopDate:(...args)=>shopDate(...args),render,
    desktopCardHeight:(...args)=>desktopCardHeight(...args)},{
    get habitsApi(){return habitsApi},get togetherSpace(){return togetherSpace}});
  const {desktopSnapshot,mountPagination,
    habitWidgets,habitIds,desktopPageStart,desktopPageFor,desktopLayout,habitRing,
    changeDesktopPage,saveDesktopOrder,editDesktopIcon,desktopCardOrder,desktopChar,home,
    desktopBoard,clickHome}=desktopUi;
  const modelRequestsApi=createModelRequests({legacyStore,state:fields('settings desktopNotePlan couples user'),reportSaveFailure,systemLocale,esc,
    pic,localDay,accountMode,dailyZone:(...args)=>dailyZone(...args),chatReplyLanguages,
    voiceAddressText,
    useBookStore:(...args)=>useBookStore(...args),uuid},{
    get memoryPage(){return memoryPage}});
  const {archiveModelOutput,modelClient,sceneDiagnostics,sceneBinding,recordSceneUsage,sceneUsage,
    requestGlobalText,textPersona,userPersona,userAvatarForModel,textResponseLanguage,
    textRequestFailure}=modelRequestsApi;
  const toolBindingApi=createToolBinding({phoneDialogs,state:fields('settings'),permissionNames,systemLocale,route,view,esc,role,
    button,accountMode,chatJobs,modelClient,settingToggle:(...args)=>settingToggle(...args),
    voiceAddressText,uuid},{
    get appToolsApi(){return appToolsApi},get phoneAccessApi(){return phoneAccessApi}});
  const {ownerRoleTools,hasForegroundTools,managedTasks,appToolGranted,readAppFeatureCapabilities,
    appToolRequest,restoreAppToolBinding,leaveAppToolRole,invalidateAppToolBinding,
    appToolPermissionRows,changeAppBatch,changeAppToolPermission}=toolBindingApi;
  const {appToolText,appToolLocalDate,readCalendarForTool,sharedNotesForTurn,privateRoleFlag,
    choosePrivateItem,approvePrivateAction,privateNotes,privateNote,privateReads,
    validAgreementTitle,calendarSlotValid,matchingAgreements,requireCalendarReceipt}=createAppReads({phoneDialogs,legacyStore,permissionNames,route,role,name,localDay,
    calendarMonthEvents:(...args)=>calendarMonthEvents(...args),
    habitChatContext:(...args)=>habitChatContext(...args),
    relationshipDate:(...args)=>relationshipDate(...args),hasForegroundTools,modelClient,
    canViewMoment:(...args)=>canViewMoment(...args),
    voiceAddressText,
    notesEntries:(...args)=>notesEntries(...args),
    sharedBookForRole:(...args)=>sharedBookForRole(...args)},{
    get bookReader(){return bookReader}});
  const {dailyCharacterFailures,dailyUnknown,dailyPending,dailyChange,dailyZone,dailyDates,
    dailyMaterial,dailyHistory,hasDailyEntry,withDailyEntry,dailyRetryButtons,
    refreshCharacterDaily,requestCharacterDaily,refreshChatInsights}=createDailyWork({legacyStore,state:fields('roles settings'),pageWrites,systemText,route,view,esc,role,
    modelConversation,archiveModelOutput,save,saveState,localDay,openedAt,accountMode,
    normalizeSchedule:(...args)=>normalizeSchedule(...args),
    parseCharacterSchedule:(...args)=>parseCharacterSchedule(...args),
    chatInsights:(...args)=>chatInsights(...args),chatJobs,requestGlobalText,
    textResponseLanguage,characterPersona:(...args)=>characterPersona(...args),
    refreshChatThread,voiceAddressText,
    queueTimedCheck:(...args)=>queueTimedCheck(...args)},{
    get chatHistoryApi(){return chatHistoryApi}});
  const roleEditor=createCharacters({phoneDialogs,state:fields('roles messages posts'),permissionNames,systemText,route,view,
    esc,pic,role,name,avatar,button,heading,headingAction,menuKey,roleMenu,visibleInChat,save,
    saveState,field,quoteText:(...args)=>quoteText(...args),ownerRoleTools,hasForegroundTools,
    cardMemory:globalThis.SnowPhoneModelClient?.memoryEnabled?
      async(id,operation)=>modelClient().memoryRequest('action',{ref:await memoryPreview.binding(id,true,'card'),operation}):undefined,
    appToolPermissionRows,accountMode,adaptiveSetting:()=>adaptiveSetting(),budgetText:(...args)=>budgetText(...args),
    activeVoice:(...args)=>activeVoice(...args),uiIcon,voiceAPI,
    testRoleVoice:(...args)=>testRoleVoice(...args),
    musicChatPreview:(...args)=>musicChatPreview(...args),forumText,go,
    uuid,readImage:(...args)=>readImage(...args),closeMenus:(...args)=>closeMenus(...args)});
  const {beginRole,
    roleList,profileImagePicker,characterForm,roleVoice,profile,clickRole,clickCharacter,
    submitRole,importCharacter}=roleEditor;
  const speechPlayer=createSpeech({legacyStore,phoneDialogs,state:fields('messages couples roles settings'),
    syncChatWithdrawals:(...args)=>syncChatWithdrawals(...args),downloadBlob,voiceAPI,
    voiceAddressText,textRequestFailure,
    requestVoice:(...args)=>requestVoice(...args),
    saveMessageVoice:(...args)=>saveMessageVoice(...args)});
  const {messageAudio,activeVoice,clearMessageAudio,voiceBlob,stopSpeech,playMessageVoice}=speechPlayer;
  const memoryData=fields('roles messages settings');
  const memoryPreview=createMemoryPreview({
    route,memoryHistory,view,phoneDialogs,legacyStore,systemLocale,esc,role,name,cachedPictures,
    avatar,headingAction,visibleInChat,messages,localDay,showChatSource:(...args)=>showChatSource(...args),
    messageSavedByUser:(...args)=>messageSavedByUser(...args),modelClient,sceneUsage,downloadBlob,uiIcon,
    render,go,openPage,navigateBack,hasScene:id=>sceneDiagnostics.has(id),
    conversation:()=>memoryData.messages,findRole:id=>memoryData.roles.find(item=>item.id===id),
    motionEnabled:()=>memoryData.settings.interfaceMotion
  });
  const memoryPage={memoryPreview};
  const accountSettingsApi=createAccountSettings({phoneDialogs,state:fields('user roles'),pageWrites,systemLocale,systemFontSize,route,view,
    esc,pic,name,cachedPictures,button,heading,headingAction,accountMode,modelClient,uiIcon,
    chatComposerBusy:(...args)=>chatComposerBusy(...args),
    showMessageCard:(...args)=>showMessageCard(...args),render,
    go,openPage,
    imageDataUrl:(...args)=>imageDataUrl(...args)});
  const {settingsHub}=accountSettingsApi;
  const {logAction,declinesSpending,removeDeclinedSpending,watchActions,activityReceipt,
    activitySummary,autoMediaSummary,offlineNoteSummary}=createActivity({legacyStore,systemLocale,esc,localDay,chatResults,
    budgetText:(...args)=>budgetText(...args)});
  const recordingApi=createRecording({route,view,textRequestFailure,voiceAPI,voicePanel,
    voiceDraft:(...args)=>voiceDraft(...args),voiceUpload:(...args)=>voiceUpload(...args)});
  const {detachRecorder,
    chatRecordingDrafts,sttMicIcon}=recordingApi;
  const {normalizeSchedule,parseCharacterSchedule,readCharacterActivity,currentCharacterSchedule}=createSchedule({localDay,voiceAddressText});
  const plants=createDreamPlants();
  const dream=createDreamGarden({plants,scene:createDreamScene(plants),view,esc,name,localDay,systemLocale,
    state:fields('couples coupleDesktopRoleId togetherRoleId roles settings messages'),accountMode,legacyStore,
    render,commitAppToolFields,coreModelRequest,modelClient,
    declinesGarden:text=>declinesGarden(text),couplePanel:(...args)=>couplePanel(...args),
    closePanel:()=>togetherSpace.closeCouplePanel()});
  const gardenPlants=plants.flowers,gardenGoal=plants.goal;
  const gardenText=(zh,en)=>systemLocale()==='en'?en:zh;
  const gardenScreen=dream.screen;
  function refreshGarden(at){dream.refreshDay(at);void dream.dailyCare();}
  function gardenPlant(garden){
    const plant=garden?.dream?.active;
    return plant&&{species:plant.species,health:100,care:plant.days.length,careGoal:plants.goal};
  }
  function readGardenTasks(garden,now){
    const plant=garden.dream?.active;
    if(!plant||plant.days.length>=plants.goal)return [];
    return [{task:'care',goal:1,completed:Number(!!plants.today(plant,localDay(new Date(now))))}];
  }
  const phoneAccessApi=createPhoneAccess({legacyStore,state:fields('settings posts forum'),apps,systemText,view,esc,save,walletBalance,
    upcomingCalendar:(...args)=>upcomingCalendar(...args),hasForegroundTools,toolBindingApi,
    appToolGranted,canViewMoment:(...args)=>canViewMoment(...args),
    recentCharText:(...args)=>recentCharText(...args),
    shopDeliveryStage:(...args)=>shopDeliveryStage(...args)},{
    get orders(){return orders}});
  const {reversePeekAllows,passivePhoneApps,readPassivePhoneApp,authorizedPhonePreview,
    reversePeekSettings,updateReversePeek,changePeek}=phoneAccessApi;
  const imagesApi=createImages({legacyStore,state:fields('roles settings user'),pageWrites,systemLocale,pic,messages,
    eligibleChatContext,archiveModelOutput,toolBindingApi,appToolGranted,modelClient,
    requestGlobalText,coreModelRequest,imageAPI,forumText,
    imageSignature:(...args)=>imageSignature(...args),uuid});
  const {sceneRowIds,generateMessageImage,generateChatScene,generateAppImage,requestAppImage,
    compactAppImage,imageDataUrl,readImage}=imagesApi;
  const chatHistoryApi=createChatHistory({earlierMessages:id=>{
    const attempt=navigationId;
    return pageWrites.earlierMessages(id,()=>attempt===navigationId&&route.page==='chat'&&route.roleId===id);
  },legacyStore,phoneDialogs,state:fields('roles messages'),systemLocale,systemText,
    showTemporaryDialog,route,view,esc,pic,role,name,cachedPictures,visibleInChat,messages,
    localDay,archiveClock,walletMoney,accountMode,currentCharacterSchedule,hasDailyEntry,
    dailyRetryButtons,renderBubble:(...args)=>renderBubble(...args),chatResults,modelClient,
    refreshChatThread,uiIcon,voiceAddressText,
    notesEntries:(...args)=>notesEntries(...args),go,uuid});
  const {leaveStaleThread,
    chatQuoteDrafts,quoteUnavailable,withdrawnLabel,quoteText,liveQuoteSource,messageQuotes,
    draftQuotes,draftQuotesHTML,updateQuotes,addChatQuote,locateChatQuote,archivedQuoteMenu,
    readOnlyQuoteMenu,loadEarlierChat,emptyArchive,historyDiagnostic,chatInsights,
    showChatSource,orderedDiaries,extendLiveChat,chatTimeline}=chatHistoryApi;
  const togetherSpace=createTogether({phoneDialogs,legacyStore,
    state:fields('roles settings user messages','couples togetherRoleId coupleDesktopRoleId'),
    systemLocale,systemText,localizeUI,route,messageAudio,speechPlayer,view,esc,pic,name,
    avatar,heading,headingAction,messages,save,activePartner:(...args)=>activePartner(...args),
    relationshipDate:(...args)=>relationshipDate(...args),
    saveRelationshipDate:(...args)=>saveRelationshipDate(...args),
    daysTogether:(...args)=>daysTogether(...args),field,
    favoriteKey:(...args)=>favoriteKey(...args),messageSavedByUser:(...args)=>messageSavedByUser(...args),voiceBlob,stopSpeech,
    playMessageVoice,uiIcon,voiceAddressText,
    voiceUpload:(...args)=>voiceUpload(...args),gardenText,gardenScreen,dream,
    togetherInvitationHTML:(...args)=>togetherInvitationHTML(...args),
    finishTogetherInvitation:(...args)=>finishTogetherInvitation(...args),
    render,uuid,imageDataUrl});
  const {readCoupleScroll,restoreCouplePanel,closeCouplePanel,
    coupleAwards,couplePanel,togetherHeat,coupleScreen,saveMessageVoice,
    toggleCoupleMessage,clickTogether,submitKeepsake}=togetherSpace;
  const invitationsApi=createInvitations({legacyStore,state:fields('roles togetherRoleId couples messages'),systemLocale,
    systemEnglish,systemText,route,view,esc,pic,name,avatar,save,localDay,accountMode,
    managedTasks,requestGlobalText,textPersona,textResponseLanguage,textRequestFailure,
    characterPersona:(...args)=>characterPersona(...args),
    recentCharText:(...args)=>recentCharText(...args),coreModelRequest,togetherSpace,
    gardenText,render,uuid,readImage,chatImages:modelRequestsApi.chatImages,commitAppToolFields});
  const {refreshDailyInvitation,togetherInvitationHTML,finishTogetherInvitation,sendTogetherReply,
    changeInvitationPhoto}=invitationsApi;
  const bookReader=createReader({legacyStore,state:fields('settings roles'),pageWrites,reportSaveFailure,systemLocale,
    localizeUI,showTemporaryDialog,route,view,esc,pic,role,name,cachedPictures,avatar,
    headingAction,save,managedTasks,appToolText,requestGlobalText,textResponseLanguage,
    textRequestFailure,characterPersona:(...args)=>characterPersona(...args),
    worldbookContext:(...args)=>worldbookContext(...args),
    updateRangeProgress:(...args)=>updateRangeProgress(...args),
    render,uuid});
  const {backBook,
    bookActive,deletingBooks,useBookStore,imageSignature,bookScreen,
    bookProgressKey,sharedBookForRole,sharedReadingContext,leaveReadingBubble,mountBookReader,
    bookAction}=bookReader;
  const {trailGames,canInviteTrail,trailRequest,trailCard,trailScreen,syncTrail,trailClick}=createTrail({state:fields('settings roles messages'),systemLocale,route,view,esc,role,name,heading,
    hasForegroundTools,toolBindingApi,appToolGranted,restoreAppToolBinding,modelClient,
    voiceAddressText,render,
    go});
  const {mountCartSelection,
    shopCatalog,shop,shopActive,shopData,shopTotal,shopDate,shopDeliveryMs,shopDeliveredStage,
    shopDeliveryStage,isSelfShopOrder,needsArrival,shopChatCard,updateShopOrders,shopScreen,
    shopAction,submitShop}=createShopping({state:fields('roles user','shopping'),systemLocale,systemText,route,view,esc,pic,role,
    name,messages,eligibleChatContext,save,saveState,walletRollback,runWalletTask,walletDebit,
    walletPaymentInfo,walletPaymentError,requestGlobalText,characterPersona:(...args)=>characterPersona(...args),textRequestFailure,generateAppImage,
    uiIcon,imageAPI,voiceAddressText,
    requiresArrivalConfirmation:(...args)=>requiresArrivalConfirmation(...args),
    arrivalButton:(...args)=>arrivalButton(...args),
    completeDeliveries:(...args)=>completeDeliveries(...args),
    itemArt:(...args)=>itemArt(...args),itemChatCard:(...args)=>itemChatCard(...args),
    storeSearch:(...args)=>storeSearch(...args),storeHeader:(...args)=>storeHeader(...args),
    render,uuid});
  const inspector=createInspection({legacyStore,phoneDialogs,
    state:fields('shopping deliveryOrders wallet roles messages','inspectedPhones reelSaves inspectCards inspectLikes inspectSent bookNotes'),
    systemLocale,systemText,localizeUI,route,view,esc,pic,name,avatar,backIcon,heading,
    messages,eligibleChatContext,save,localDay,peekClock,
    calendarEntries:(...args)=>calendarEntries(...args),requestGlobalText,textResponseLanguage,worldbookContext:(...args)=>worldbookContext(...args),
    textRequestFailure,characterPersona:(...args)=>characterPersona(...args),generateAppImage,
    uiIcon,imageAPI,voiceAddressText,
    deliveryMoney:(...args)=>deliveryMoney(...args),render,uuid});
  const {leaveInspection,
    inspected,phoneText,phoneList,phoneActive,phoneNews,roleAccount,rolePosting,
    inspectPhoneScreen,updatePeekVisit,openPeekPicker,inspectPhoneAction,submitPhoneSearch,
    submitInspected}=inspector;
  const orders=createDelivery({state:fields('generatedDeliveryShops deliveryNames roles shopping','messages deliveryOrders'),
    systemLocale,route,view,esc,pic,name,cachedPictures,avatar,backIcon,save,saveState,
    openedAt,walletRollback,runWalletTask,walletDebit,walletPaymentInfo,walletPaymentError,
    renderBubble:(...args)=>renderBubble(...args),requestGlobalText,textRequestFailure,uiIcon,
    phoneText,phoneList,shopActive,needsArrival,render,uuid});
  const {openDelivery,readDeliveryScroll,mountDelivery,
    deliveryShops,deliveryStatuses,deliveryOrder,deliveryOrders,deliveryMoney,
    deliveryStore,deliveryName,deliveryItems,requiresArrivalConfirmation,arrivalButton,
    startDelivery,completeDeliveries,giftLid,itemArt,itemChatCard,deliveryChatCard,
    decideDeliveryOrder,deliveryCart,storeSearch,storeHeader,deliveryScreen,deliveryAction,
    filterDelivery,submitDelivery,changePayment}=orders;
  const {giftMenu,backgroundAppTools,registerShopNoteTools,sendCatalogGift}=createGiftTools({legacyStore,
    state:fields('notes note messages generatedDeliveryShops shopping wallet deliveryOrders user'),
    pageWrites,route,appToolText,approvePrivateAction,privateNotes,declinesSpending,
    voiceAddressText,deliveryShops,deliveryOrder,
    deliveryOrders,deliveryStore,deliveryName,deliveryItems,startDelivery,deliveryCart,
    rolePosting,commitAppToolFields,shopCatalog,shopTotal,shopDeliveryMs,shopDeliveryStage,
    notesEntries:(...args)=>notesEntries(...args),uuid});
  const {privateListening,registerMusicChatTools,prepareListeningChoice,attachListeningChoice,
    acceptListeningCard,applySharedMusic}=createListening({phoneDialogs,legacyStore,state:fields('settings messages sharedMusicPlaylists'),
    pageWrites,route,role,name,hasForegroundTools,toolBindingApi,appToolGranted,
    restoreAppToolBinding,appToolText,chatJobs,modelClient,
    voiceAddressText,player,likeUpdates,musicLibraryApi,
    remoteMusic,musicAPI,musicTracks,hasMusicJudgment:(...args)=>hasMusicJudgment(...args),
    sharedPlaybackContext:(...args)=>sharedPlaybackContext(...args),
    musicCardCover:(...args)=>musicCardCover(...args),
    musicCardSong:(...args)=>musicCardSong(...args),stopMusic,commitAppToolFields,
    performMusicAction},{
    get musicViewApi(){return musicViewApi},get musicShareApi(){return musicShareApi}});
  const appToolsApi=createAppTools({legacyStore,state:fields('wallet forum settings sharedMusicPlaylists messages roles'),
    pageWrites,route,role,name,localDay,walletMonth,readCharacterActivity,
    requestCharacterDaily,hasForegroundTools,toolBindingApi,appToolGranted,appToolRequest,
    appToolText,readCalendarForTool,sharedNotesForTurn,privateRoleFlag,privateNotes,
    privateNote,privateReads,commitPrivateAction:(...args)=>commitPrivateAction(...args),
    chatJobs,modelClient,chatReplyLanguages,
    registerCoupleReadingTools:(...args)=>registerCoupleReadingTools(...args),
    taskTextHash:(...args)=>taskTextHash(...args),readPassivePhoneApp,gardenPlants,gardenGoal,
    readGardenTasks,gardenPlant,player,registerMusicChatTools,musicTracks,commitAppToolFields,
    applySharedMusic,backgroundAppTools,registerShopNoteTools,sendCatalogGift,
    notesEntries:(...args)=>notesEntries(...args),
    applyForumTool:(...args)=>applyForumTool(...args),deletingBooks,useBookStore,
    bookProgressKey,sharedBookForRole,leaveReadingBubble,canInviteTrail,
    giveSimulatedGift:(...args)=>giveSimulatedGift(...args)});
  const {sensitiveForum,appToolHandlers}=appToolsApi;
  const {characterCatalog,privateTurnChoices,calendarWriteRequest,applyTurnChoices,
    prepareTurnHandlers,declinedToolNotice,turnStatus,agentNotice}=createTurnActions({legacyStore,state:fields('notes note couples events settings shopping wallet'),pageWrites,
    systemText,route,role,localDay,toolBindingApi,appToolGranted,appToolText,
    approvePrivateAction,privateNotes,validAgreementTitle,calendarSlotValid,matchingAgreements,
    requireCalendarReceipt,modelClient,declinesGarden:(...args)=>declinesGarden(...args),
    savedCouple:(...args)=>savedCouple(...args),
    canAskTogether:(...args)=>canAskTogether(...args),logAction,watchActions,
    voiceAddressText,deliveryOrder,deliveryCart,roleAccount,
    commitAppToolFields,shopCatalog,giftMenu,backgroundAppTools,
    notesEntries:(...args)=>notesEntries(...args)});
  const musicShareApi=createMusicShare({phoneDialogs,state:fields('roles settings messages sharedMusicPlaylists'),pageWrites,
    systemText,localizeUI,showTemporaryDialog,pending,view,esc,role,name,avatar,saveState,
    withdrawnLabel,hasForegroundTools,toolBindingApi,managedTasks,appToolGranted,appToolText,
    privateRoleFlag,musicQuoteHTML:(...args)=>musicQuoteHTML(...args),
    musicShareCardHTML:(...args)=>musicShareCardHTML(...args),
    replyToPrivateMessage:(...args)=>replyToPrivateMessage(...args),
    voiceAddressText,musicModes,player,musicAPI,
    musicCover,musicTracks,musicCommentReads,getNeteaseSong,musicIcon,musicAction,
    commitAppToolFields,applySharedMusic,performMusicAction,go,uuid},{
    get musicViewApi(){return musicViewApi}});
  const {hasMusicJudgment,rememberMusicJudgment,sharedPlaybackContext,prepareMusicShare,
    saveMusicShare,musicCardCover,musicCardSong,musicCardTrack,musicChatPreview,musicShareText,
    finishMusicShare,shareContacts,openMusicShare,openMusicPanel}=musicShareApi;
  const musicViewApi=createMusicView({state:fields('settings musicImport roles'),systemLocale,systemText,localizeUI,
    showTemporaryDialog,route,view,esc,name,localDay,
    voiceAddressText,player,musicLibraryApi,musicOnline,
    musicAPI,loadLikedSongs,updateMusicLike,
    setupNeteaseAccount:(...args)=>setupNeteaseAccount(...args),musicFiles,musicTracks,
    musicShareApi,applyNeteaseLyrics,musicIcon,musicPlayer,openMusicShare,stopMusic,
    updateMusic,performMusicAction,go,
    navigateBack,
    returnToMusicChat});
  const {musicApp}=musicViewApi;
  const voiceSettingsApi=createVoiceSettings({phoneDialogs,voiceAddressText,route,view,esc,archiveModelOutput,textRequestFailure,
    activeVoice,voiceAPI,voicePanel,loadModels,sttMicIcon,render});
  const {releaseVoicePreview,
    voiceModelFields,voiceDraft,voiceModelAction,voiceModelBody,
    testRoleVoice,requestVoice,voiceUpload,transcribeVoice,changeProtocol}=voiceSettingsApi;
  const {calendarMonthEvents,calendarEntries,upcomingCalendar,calendarScreen,eventScreen,
    newCalendarEvent,saveManualEntry,clickCalendar,submitEvent,changePicker}=createCalendar({phoneDialogs,state:fields('roles events couples messages'),systemLocale,systemText,route,
    discardParent,esc,name,avatar,heading,headingAction,saveState,localDay,
    relationshipDate:(...args)=>relationshipDate(...args),field,readCharacterActivity,
    showChatSource,voiceAddressText,render,
    go,openPage,uuid});
  const habitsApi=createHabits({state:fields('settings roles','habitCheckins habitWakeups messages'),pageWrites,
    systemLocale,systemText,showTemporaryDialog,route,view,esc,save,localDay,accountMode,
    barPending,habitWidgets,habitIds,habitRing,desktopChar,chatJobs,modelClient,
    requestGlobalText,textResponseLanguage,chatPersona:(...args)=>chatPersona(...args),
    recentCharText:(...args)=>recentCharText(...args),
    showIncomingMessage:(...args)=>showIncomingMessage(...args),
    senseSteps:(...args)=>senseSteps(...args),coreModelRequest,voiceAddressText,
    render,go,uuid,
    queueTimedCheck:(...args)=>queueTimedCheck(...args)});
  const {habitRecord,habitChatContext,habitButton,showHabitUndo,undoHabit,pendingHabitWakeup,
    senseContact,flushHabitWakeup,openHabitSteps,linkedSteps,clickHabit}=habitsApi;
  const {activePartner,relationshipDate,saveRelationshipDate,daysTogether,clickAnniversary}=createRelationships({state:fields('couples roles','togetherRoleId'),save,localDay,appToolLocalDate,
    togetherSpace,go});
  const desktopNotesApi=createDesktopNotes({legacyStore,removeDesktopPlan,state:fields('roles','desktopNotePlan desktopNotes'),route,
    view,esc,name,save,localDay,accountMode,desktopUi,desktopChar,
    managedTasks,requestGlobalText,textResponseLanguage,textRequestFailure,
    characterPersona:(...args)=>characterPersona(...args),
    recentCharText:(...args)=>recentCharText(...args),coreModelRequest,gardenText,
    render,uuid});
  const {desktopNotePreview,parsePlannedNote,refreshPlannedDesktopNote}=desktopNotesApi;
  const {dailyFeedback,writeDailyManually,openCharacterDiary}=createDiary({phoneDialogs,systemText,esc,role,name,modelConversation,localDay,accountMode,
    orderedDiaries,dailyUnknown,dailyPending,dailyDates,dailyMaterial,dailyHistory,
    requestCharacterDaily,uiIcon,voiceAddressText});
  const {commitPrivateAction}=createPrivateActions({legacyStore,state:fields('notes note events couples settings posts'),pageWrites,
    systemText,role,name,choosePrivateItem,approvePrivateAction,privateNote,
    validAgreementTitle,calendarSlotValid,matchingAgreements,requireCalendarReceipt,
    canViewMoment:(...args)=>canViewMoment(...args),voiceAddressText,commitAppToolFields,
    notesEntries:(...args)=>notesEntries(...args),uuid});
  const {userProfile,identityCards,clickIdentity}=createIdentity({legacyStore,phoneDialogs,state:fields('user'),route,view,esc,avatar,heading,saveState,
    field,profileImagePicker,uiIcon,forumText,render,uuid,
    imageDataUrl,readImage});
  const activeVoiceReceipts=new WeakSet();
  const {savingFavorites,favoriteKey,messageSavedByUser,savedHeart,musicQuoteHTML,musicInvitePresentation,musicShareCardHTML,
    renderBubble,savedReactions,reactionButtons}=createBubbles({state:fields('couples messages settings roles'),systemLocale,systemText,esc,pic,name,
    walletMoney,amber,withdrawnLabel,messageQuotes,chatDeliveryStatus,displayChatMessage,activeVoiceReceipts,
    uiIcon,voiceAddressText,sttMicIcon,deliveryOrder,giftLid,deliveryChatCard,player,
    musicTracks,musicIcon,musicCardCover,musicCardTrack,shopData,shopChatCard,
    toysInviteCard:(...args)=>toysInviteCard(...args),trailCard,
    chatGiftMedia:(...args)=>chatGiftMedia(...args),
    formatCallDuration:(...args)=>formatCallDuration(...args)});
  const {declinesGarden,savedCouple,canAskTogether,registerCoupleReadingTools}=createCoupleTools({legacyStore,state:fields('couples togetherRoleId messages roles'),pageWrites,route,role,
    messages,localDay,relationshipDate,approvePrivateAction,chatJobs,modelClient,
    privateTurnChoices,voiceAddressText,gardenPlants,coupleAwards,togetherHeat,invitationsApi,commitAppToolFields,
    deletingBooks});
  const {clearWithdrawnMedia,syncChatWithdrawals}=createWithdrawals({legacyStore,state:fields('','user messages'),pageWrites,route,view,chatQuoteDrafts,
    draftQuotes,updateQuotes,chatJobs,chatResults,modelRequestsApi,stopChatJob,
    rememberChatFailure,refreshChatThread,clearMessageAudio,imagesApi,sceneRowIds,
    render});
  const {chatPersona,characterPersona}=createPersona({name,userPersona});
  const {taskTextHash,applyChatQuotes,mergeChatInsights,refreshRecoveredChat,recoverAccountTask}=createTaskRecovery({legacyStore,desktopNotesApi,refreshChatInsights,parseInvitation:invitationsApi.parseInvitation,
    pageWrites,chatJobs,barPending,coreModelRequest,
    state:fields('roles messages desktopNotePlan desktopNotes togetherRoleId couples settings'),
    route,pending,view,name,cachedPictures,localDay,desktopNotePreview,parsePlannedNote,
    chatTimeline,dailyChange,dailyZone,chatResults,modelClient,rememberChatFailure,chatResult,agentNotice,
    chatThreadContent,withdrawalNotice,saveRecoveredTask,savedReactions,
    recoverCharMedia:(...args)=>recoverCharMedia(...args),
    showIncomingMessage:(...args)=>showIncomingMessage(...args),togetherSpace,
    render,uuid},{
    get timedWorkApi(){return timedWorkApi}});
  const {completeCharAvatar,charMediaEnabled,saveChatPhoto,recoverCharMedia,completeCharMedia}=createReplyMedia({coreModelRequest,legacyStore,state:fields('roles settings','messages'),pageWrites,route,pic,save,
    managedTasks,chatJobs,avatarAttempts,avatarChangeEnabled,modelClient,textRequestFailure,activeVoiceReceipts,
    taskTextHash,saveRecoveredTask,refreshRecoveredChat,generateAppImage,voiceAPI,requestVoice,
    voiceUpload,uuid});
  const {openChatBubble,messageMenu,messageForBubble}=createMessageActions({phoneDialogs,legacyStore,state:fields('settings','messages'),systemLocale,systemText,
    showTemporaryDialog,route,view,esc,pic,messages,save,walletMoney,newCalendarEvent,
    chatQuoteDrafts,quoteUnavailable,quoteText,draftQuotes,addChatQuote,readOnlyQuoteMenu,
    memoryPreview,savingFavorites,favoriteKey,messageSavedByUser,savedHeart,savedReactions,reactionButtons,chatJobs,
    chatResults,chatStaged,modelClient,textRequestFailure,stopChatJob,rememberChatFailure,
    clearWithdrawnMedia,withdrawalNotice,replyToPrivateMessage:(...args)=>replyToPrivateMessage(...args),saveChatPhoto,clearMessageAudio,
    voiceBlob,downloadBlob,imagesApi,sceneRowIds,generateMessageImage,generateChatScene,
    generateAppImage,uiIcon,voiceAddressText,saveMessageVoice,toggleCoupleMessage,
    musicShareText,render,uuid});
  const {canViewMoment,composeMoment,momentAuthor,normalizedComment,momentComments,recentCharText,
    refreshMoments,feed,clickLike,submitMoment,changeMoment}=createMoments({state:fields('roles user settings','posts'),systemLocale,route,discardParent,view,esc,pic,
    role,name,avatar,backIcon,messages,eligibleChatContext,save,saveManualEntry,desktopChar,
    field,requestGlobalText,textPersona,textResponseLanguage,textRequestFailure,
    characterPersona,generateAppImage,uiIcon,render,
    openPage,uuid,readImage,
    showMomentPhoto:(...args)=>showMomentPhoto(...args)});
  const senseApi=createSense({phoneDialogs,state:fields('settings'),systemLocale,systemText,route,view,esc,backIcon,
    save,localDay,habitWidgets,habitIds,habitsApi,habitRecord,habitButton,
    locationRequest:(...args)=>locationRequest(...args),coreModelRequest,voiceAddressText});
  const {senseSteps,senseDashboard,senseSetting,refreshSense,mountSense,manageSense}=senseApi;
  const {settingToggle,applySystemFont,fontFamilySettings,settings,applyTheme,appearance,
    personalPreference,stickerImportHint,stickerManagement,general,behavior,clickWallpaper,
    clickAppearance,changeWallpaper,changePreference,adaptiveEnabled,adaptiveSetting}=createPreferences({phoneDialogs,state:fields('settings'),colors,optionGroups,systemLanguages,systemLocale,
    standardFontSize,systemFontSize,systemText,route,view,esc,pic,role,cachedPictures,button,
    heading,headingAction,infoBubble,save,accountMode,hasForegroundTools,restoreAppToolBinding,
    invalidateAppToolBinding,cancelAvatarChanges,modelClient,uiIcon,
    budgetText:(...args)=>budgetText(...args),settingsHub,reversePeekSettings,
    weatherSetting:(...args)=>weatherSetting(...args),coreGenerationKeys,textPanel,loadModels,
    modelSettingsApi,voiceAddressText,musicShareApi,
    applyAccent:(...args)=>applyAccent(...args),render,readImage});
  const {budgetText,budgetRequest,ownerBudgetPage,submitBudget}=createBilling({phoneDialogs,state:fields('roles'),pageWrites,systemLocale,route,esc,name,heading,
    settingToggle,activitySummary,autoMediaSummary,offlineNoteSummary,coreModelRequest,
    render});
  const {wakePage,mountWakePage}=createWakeSettings({heartSettings,phoneDialogs,state:fields('roles settings'),
    systemLocale,route,view,esc,role,name,heading,budgetText,coreModelRequest});
  const {dismissIncoming,chatComposerBusy,showIncomingMessage,showMessageCard}=createNotifications({state:fields('roles'),systemLocale,route,pending,view,quoteText,draftQuotes,chatStaged,
    settingsHub,voiceAddressText,recordingApi,chatRecordingDrafts});
  const {locationRequest,prepareCharacterWeather,weatherSetting,saveWeatherLocation,
    locateForWeather,updateWeather}=createWeather({state:fields('settings roles'),systemLocale,route,view,esc,role,name,infoBubble,save,
    accountMode,textRequestFailure,coreModelRequest,render,uuid});
  const imageSettingsApi=createImageSettings({phoneDialogs,route,view,esc,textRequestFailure,requestAppImage,imageAPI,imagePanel,
    loadModels,voiceAddressText,render});
  const {leaveImagePreview,
    imageModelFields,imageModelAction,imageModelBody}=imageSettingsApi;
  const {renderMusicFloat,hideDesktopIconEdit,clickAfterDrag}=createLayoutGestures({state:fields('settings appOrder desktopLayoutVersion desktopPageCount','musicFloatPosition'),route,
    view,save,desktopPageStart,desktopPageFor,desktopLayout,desktopUi,changeDesktopPage,
    saveDesktopOrder,editDesktopIcon,showHabitUndo,player,musicIcon,
    render});
  const {setupNeteaseAccount}=createMusicAccount({systemLocale,systemText,musicLibraryApi,remoteMusic,musicAPI,musicApp});
  const {notesEntries,notesScreen,openNoteEditor,filterNotes,clickNote}=createNotes({phoneDialogs,state:fields('note','notes'),systemLocale,localizeUI,view,esc,headingAction,
    save,localDay,uiIcon,voiceAddressText,render,uuid});
  const toysApi=createToys({legacyStore,phoneDialogs,state:fields('settings messages roles'),systemLocale,route,
    pending,view,esc,role,name,avatar,heading,headingAction,pageWrites,save,privateRoleFlag,
    requestGlobalText,textRequestFailure,characterPersona,commitAppToolFields,
    worldbookContext:(...args)=>worldbookContext(...args),render,
    go,navigateBack,uuid});
  const {backToys,
    canOfferToys,attachToysInvitation,toysInviteCard,answerToysInvitation,toysActive,
    toysScreen,sendToysMessage,toysAction}=toysApi;
  const {applyForumTool}=createForumTools({state:fields('roles forum messages settings'),pic,appToolText,generateAppImage,
    commitAppToolFields,forumText,forumPeople,createForumData,forumPerson,forumCountries,
    deleteForumPost,requestForumRecords:(...args)=>requestForumRecords(...args),
    collectForumRecords:(...args)=>collectForumRecords(...args),uuid});
  const {reportForumRequestFailure,forumWorldbookMessages,requestForumRecords,collectForumRecords,
    generateForumPosts}=createForumPosts({state:fields('settings roles forum'),name,hasForegroundTools,appToolRequest,
    requestGlobalText,textRequestFailure,chatReplyLanguages,generateAppImage,
    commitAppToolFields,forumText,forumActive,forum,forumView,forumPeople,forumData,saveForum,
    forumEngagement,forumRanges,forumPreferences,redrawForum,
    worldbookContext:(...args)=>worldbookContext(...args),uuid});
  const worldbookApi=createWorldbook({state:fields('roles','worldbooks'),systemLocale,showTemporaryDialog,route,view,esc,name,
    avatar,heading,headingAction,save,field,
    updateRangeProgress:(...args)=>updateRangeProgress(...args),
    render,uuid});
  const {backWorldbook,
    activeWorldbook,worldbookContext,worldbookScreen,worldbookAction}=worldbookApi;
  const {previewAppearance,applyAccent,applyTransparency,updateRangeProgress,fitChatViewport,memoryStyles}=createAppearance({route,view});
  const controlsApi=createControls({systemText,view,changeAppBatch,uiIcon});
  const {setChatExtras,closeFloatingSelect,closeMenus}=controlsApi;
  const momentActionsApi=createMomentActions({phoneDialogs,state:fields('posts'),route,view,pic,name,cachedPictures,save,momentAuthor,
    normalizedComment,momentComments,refreshMoments,render});
  const {momentDeleteDialog,showMomentCommentActions,showMomentPhoto,clickMoment}=momentActionsApi;
  const {heldVoiceButtons}=createPressEvents({messageForBubble,speechPlayer,view,stageChatText,openChatBubble,messageMenu,
    showForumDelete,momentDeleteDialog,momentActionsApi,showMomentCommentActions});
  const {chatGiftMedia,showChatGifts}=createChatGifts({state:fields('shopping messages'),systemLocale,systemText,route,esc,pic,cachedPictures,
    save,itemArt,shopDeliveredStage,shopDeliveryStage,render});
  const {chatBackdrop,formatCallDuration,mayOfferAgentCall,showAgentVoiceCall,openVoiceCall}=createCalls({state:fields('settings roles messages','callHistory'),systemLocale,route,view,esc,pic,
    name,avatar,modelConversation,save,accountMode,dailyChange,requestGlobalText,
    textRequestFailure,characterPersona,stopSpeech,uiIcon,voiceAPI,recordingApi,requestVoice,
    transcribeVoice,render,uuid,controlsApi,closeFloatingSelect});
  const replyContext=createReplyContext({legacyStore,state:fields('settings callHistory'),messages,eligibleChatContext,worldbookContext,chatPersona,
    chatReplyLanguages,savedReactions,hasForegroundTools,habitChatContext,
    sharedReadingContext,authorizedPhonePreview,readCharacterActivity,sampleLocalTime,localDay});
  const stageReply=createReplyDraft({state:fields('settings','messages'),desktopNotesApi,amber,toolBindingApi,applyChatQuotes,mergeChatInsights,attachListeningChoice,
    canInviteTrail,attachToysInvitation,logAction,savedReactions,hasForegroundTools,
    activityReceipt,charMediaEnabled,uuid,withdrawalNotice,save,saveState,accountMode,
    dailyChange,showIncomingMessage,clearMessageAudio,clearWithdrawnMedia});
  const {syncSparks,localSparkFact}=createChatSparks({accountMode,pageWrites,legacyStore,modelClient,route,view,systemLocale,refreshChatThread,
    voiceAddressText,showTemporaryDialog,localDay,dailyZone,archiveClock});
  const {replyToPrivateMessage}=createPrivateReply({legacyStore,state:fields('roles settings messages'),route,pending,view,
    archiveModelOutput,save,amber,dailyZone,localSparkFact,memoryPreview,hasForegroundTools,toolBindingApi,
    managedTasks,appToolGranted,readAppFeatureCapabilities,appToolRequest,
    restoreAppToolBinding,appToolHandlers,chatJobs,chatResults,avatarAttempts,
    avatarChangeEnabled,modelClient,userAvatarForModel,textRequestFailure,changedChatApps,
    characterCatalog,privateTurnChoices,calendarWriteRequest,applyTurnChoices,
    prepareTurnHandlers,declinedToolNotice,turnStatus,rememberChatFailure,adaptiveEnabled,agentNotice,
    syncChatWithdrawals,chatPlaybackApi,presentChatReplies,renderChatReply,
    playCompletedVoice,completeCharAvatar,completeCharMedia,logAction,
    removeDeclinedSpending,activityReceipt,reversePeekAllows,passivePhoneApps,
    prepareCharacterWeather,voiceAddressText,privateListening,prepareListeningChoice,
    rememberMusicJudgment,sharedPlaybackContext,prepareMusicShare,saveMusicShare,
    canOfferToys,sharedBookForRole,trailGames,canInviteTrail,trailRequest,render,uuid,
    mayOfferAgentCall,showAgentVoiceCall,replyContext,stageReply,desktopNotesApi,chatImages:modelRequestsApi.chatImages});
  const sendingChat=new Set();
  const {openChatExtra,giveSimulatedGift}=createChatExtras({legacyStore,sendingChat,state:fields('settings roles wallet','messages'),pageWrites,systemLocale,
    systemText,route,view,pic,role,name,cachedPictures,infoBubble,save,settleWalletRecord,
    walletMoney,walletRollback,runWalletTask,walletDebit,amber,uiIcon,stickerImportHint,chatStaged,chatStagedBubbles,
    rolePosting,player,musicApp,commitAppToolFields,shop,toysApi,
    render,go,uuid,readImage,stageChatText,setChatExtras,
    showChatGifts,openVoiceCall,pending,replyToPrivateMessage});
  createInputEvents({route,view,esc,messages,changeRolePermission,changeAppBatch,changeAppToolPermission,
    editCoreParameter,filterDelivery,importMusic,inputForum,previewAppearance,
    updateRangeProgress,filterNotes,updateWeather,changeProtocol,changePayment,
    changeInvitationPhoto,changePicker,changeWallpaper,changeMoment,changePeek,
    changePreference,importCharacter});
  const {desktopCardHeight}=createDesktopGestures({state:fields('settings','cards'),route,view,save,changeDesktopPage,desktopCardOrder,
    openHabitSteps,linkedSteps,desktopUi,swapDesktopItem:desktopUi.swapDesktopItem,phoneDialogs,systemLocale,render});
  const syncPhoneBack=createHistory({phoneDialogs,route,view,navigateBack,controlsApi,
    closeFloatingSelect,closeMenus});
  const {checkAccountContact}=createAccountContact({acceptHeart,replyContext,applyChatQuotes,completeCharMedia,charMediaEnabled,uuid,state:fields('couples messages roles settings user'),pageWrites,accountMode,barPending,
    habitsApi,pendingHabitWakeup,senseContact,flushHabitWakeup,parseCharacterSchedule,
    requestCharacterDaily,toolBindingApi,appToolGranted,chatJobs,modelClient,declinesGarden,
    showIncomingMessage,coreModelRequest,commitAppToolFields,notesEntries,refreshRecoveredChat,render,
    mayOfferAgentCall,showAgentVoiceCall});
  const {clickThread,clickCard,clickExtra,clickJob}=createChatClicks({phoneDialogs,showTemporaryDialog,route,speechPlayer,view,role,
    localDay,chatHistoryApi,draftQuotes,updateQuotes,locateChatQuote,archivedQuoteMenu,
    loadEarlierChat,historyDiagnostic,extendLiveChat,dailyFeedback,writeDailyManually,
    openCharacterDiary,dailyUnknown,refreshCharacterDaily,memoryPreview,chatResults,
    stopChatJob,retryChat,openChatBubble,messageForBubble,playMessageVoice,coreModelAction,voiceAddressText,
    voiceModelAction,imageModelAction,acceptListeningCard,playMusicCard,notesEntries,
    openNoteEditor,answerToysInvitation,trailClick,setChatExtras,closeMenus,heldVoiceButtons,
    openChatExtra});
  const {clickWidget,clickShortcut,clickApp,clickBackOrOpen}=createHomeActions({reportSaveFailure,view,selectWalletTab,accountLedger,undoHabit,updateReversePeek,
    saveWeatherLocation,locateForWeather,refreshSense,manageSense,decideDeliveryOrder,
    deliveryAction,openPeekPicker,inspectPhoneAction,shopAction,toysAction,activeWorldbook,
    worldbookAction,bookActive,bookAction,render,
    navigateBack});
  const {clickInstall}=createInstall({takeInstallPrompt,systemLocale,view});
  const {submitChat}=createChatSubmit({sendingChat,state:fields('roles','messages'),route,pending,save,accountMode,chatQuoteDrafts,
    liveQuoteSource,draftQuotes,dailyChange,chatStaged,retryChat,chatPlaybackApi,
    replyToPrivateMessage,chatRecordingDrafts,render,uuid});
  const {communication,renderDock}=createPhoneDock(dock,go,button,uiIcon);
  const appScreen=createAppScreen({route,forumActive,forumScreen,toysScreen,worldbookScreen,bookScreen,musicApp,
    amber,trailScreen,deliveryScreen,shopScreen,walletScreen,accountLedger,notesScreen,
    calendarScreen,coupleScreen,inspectPhoneScreen,heading,esc});
  const settingsPages=createSettingsPages({accountMode,wakePage,senseDashboard,senseSetting,settingsHub,stickerManagement,
    personalPreference,appearance,fontFamilySettings,general,behavior,modelPage,textPanel,
    voicePanel,imagePanel,ownerBudgetPage});
  const pageHTML=createPageHTML({settingsPages,trailScreen,home,heading,roleList,headingAction,button,memoryPageHTML:memoryPreview.pageHTML,
    characterForm,profile,roleVoice,chat,desktopBoard,eventScreen,feed,composeMoment,userProfile,
    identityCards,settings,appScreen});
  const prepareDevice=createDeviceStyle({state:fields('settings'),colors,systemLocale,systemFontSize,route,view,accountMode,amber,
    applySystemFont,applyTheme,applyAccent,applyTransparency,fitChatViewport,chatBackdrop,
    communication,shopActive,phoneActive,inspected,toysActive,toysApi,forumActive,bookActive,bookReader});
  const navigation=createNavigation({apps,route,historyStack,beginRole,view,role,openWallet,accountMode,amber,
    memoryPreview,toolBindingApi,restoreAppToolBinding,leaveAppToolRole,stopSpeech,
    budgetRequest,dismissIncoming,settingsHub,enterModelPage,leaveImagePreview,hasParameterDraft,
    leaveParameters,backModelPanel,closeCouplePanel,openDelivery,leaveInspection,switchMusicPage,
    musicApp,minimizeMusic,isMusicPartner,backToys,toysActive,resetForum,forumActive,forumBack,backWorldbook,
    backBook,render});
  const timedWorkApi=createTimedWork({syncHearts,syncSparks,state:fields('desktopNotePlan couples togetherRoleId'),pageWrites,systemLocale,route,view,
    role,localDay,paintClock,accountWork,openedAt,openingDate,syncWalletSalary,accountMode,
    desktopChar,habitsApi,flushHabitWakeup,desktopNotesApi,refreshPlannedDesktopNote,
    currentCharacterSchedule,dailyCharacterFailures,dailyDates,refreshCharacterDaily,
    recoverAccountTask,agentNotice,settingsHub,senseApi,refreshSense,coreModelRequest,refreshGarden,refreshGardenNotes:dream.refreshNotes,
    invitationsApi,refreshDailyInvitation,completeDeliveries,inspected,phoneActive,phoneNews,
    updatePeekVisit,updateShopOrders,render,checkAccountContact,refreshRecoveredChat});
  const {tick,queueTimedCheck,startTimers}=timedWorkApi;
  const display=createRender({route,view,stopStalePlayback,memoryStyles,leaveStaleThread,musicApp,detachRecorder,
    readCoupleScroll,readDeliveryScroll,desktopSnapshot,releaseVoicePreview,prepareDevice,
    cachedPictures,pageHTML,amber,accountMode,mountWakePage,mountSense,mountMemory:memoryPreview.mount,mountBookReader,
    updateRangeProgress,mountPagination,mountDelivery,mountCartSelection,rebindMusicCards,
    syncTrail,renderMusicFloat,restoreCouplePanel,renderDock,tick,syncLanguage,emptyArchive,dream});
  createClicks({go,closeMenus,clickThread,
    clickCard,clickWidget,
    clickAfterDrag,clickForum,clickRole,clickIdentity,
    clickShortcut,clickNote,clickHabit,clickHome,clickPlayer,
    clickApp,clickTogether,clickCalendar,clickWallpaper,
    clickMoment,clickCharacter,clickBackOrOpen,
    clickExtra,clickInstall,
    clickJob,clickAppearance,clickAnniversary,clickLike});
  createForms({phoneDialogs,view,save,modelPanels,sendTogetherReply,sendToysMessage,submitForum,
    render,submitConfiguration,submitShop,
    submitPhoneSearch,submitDelivery,submitInspected,submitRole,
    submitChat,submitMoment,submitKeepsake,submitEvent});
  render();
  completeDeliveries();
  startTimers();
  if(accountMode&&pageWrites.saveVersion)dream.onOpen();
  return go;
}
