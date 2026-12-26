/* global createPersistence,createUi,createRoute,createLedger,createModelSettings,
  createChatPlayback,createForum,createChatJobs,createMusicLibrary,createPlayer,
  createConversation,createGames,createHome,createModelRequests,createToolBinding,
  createAppReads,createDailyWork,createCharacters,createSpeech,createAccountSettings,
  createActivity,createRecording,createSchedule,createGarden,createPhoneAccess,createImages,
  createChatHistory,createTogether,createInvitations,createReader,createTrail,createShopping,
  createInspection,createDelivery,createGiftTools,createListening,createAppTools,
  createTurnActions,createMusicShare,createMusicView,createVoiceSettings,createCalendar,
  createHabits,createRelationships,createDesktopNotes,createDiary,createPrivateActions,
  createIdentity,createBubbles,createCoupleTools,createWithdrawals,createPersona,
  createTaskRecovery,createPrivateReply,createReplyMedia,createMessageActions,createMoments,
  createSense,createPreferences,createBilling,createNotifications,createWeather,
  createImageSettings,createLayoutGestures,createMusicAccount,createNotes,createToys,
  createForumTools,createForumPosts,createWorldbook,createAppearance,createControls,
  createMomentActions,createPressEvents,createClicks,createChatGifts,createCalls,
  createChatExtras,createInputEvents,createForms,createDesktopGestures,createHistory,
  createAccountContact,createChatClicks,createHomeActions,createInstall,createChatSubmit,
  createRender,createNavigation,createTimedWork,createMemoryPreview,SnowPhoneLegacyStore */
// Compose one page after storage is ready. Forward callbacks break cycles without loading a second instance.
function startSnowPhone({legacyStore,phoneDialogs,takeInstallPrompt}){
  const pageWrites=createPersistence({legacyStore,phoneDialogs,legacy:SnowPhoneLegacyStore,role:(...args)=>role(...args),
    localDay:(...args)=>localDay(...args),dailyChange:(...args)=>dailyChange(...args),
    dailyHistory:(...args)=>dailyHistory(...args),
    withDailyEntry:(...args)=>withDailyEntry(...args),
    syncChatWithdrawals:(...args)=>syncChatWithdrawals(...args),
    voiceAddressText:(...args)=>voiceAddressText(...args),
    finishMusicShare:(...args)=>finishMusicShare(...args),
    forumText:(...args)=>forumText(...args),finishPageSave:(...args)=>finishPageSave(...args)},{
    get ui(){return ui},get modelRequestsApi(){return modelRequestsApi}});
  const {reportSaveFailure,changeRolePermission,save,saveState,walletRollback,saveRecoveredTask,
    commitAppToolFields,initWallet,fields,removeDesktopPlan}=pageWrites;
  const ui=createUi({phoneDialogs,legacyStore,state:fields('settings'),
    modelClient:(...args)=>modelClient(...args)});
  const {apps,extras,colors,optionGroups,permissionNames,systemLanguages,systemLocale,
    standardFontSize,systemFontSize,systemEnglish,systemText,localizeUI,syncLanguage,
    showTemporaryDialog,view,dock,esc,pic,name,cachedPictures,avatar,button,backIcon,heading,
    headingAction,infoBubble,menuKey,roleMenu,localDay,sampleLocalTime,peekClock,paintClock,
    archiveClock,accountWork,accountMode,field,downloadBlob,uiIcon,uuid}=ui;
  const route=createRoute({state:fields('roles')});
  const {historyStack,role,memoryHistory}=route;
  const accountLedger=createLedger({phoneDialogs,legacyStore,initWallet,state:fields('','wallet'),pageWrites,
    reportSaveFailure,systemLocale,systemText,route,view,esc,heading,save,localDay,
    walletRollback,uiIcon,voiceAddressText:(...args)=>voiceAddressText(...args),
    render:(...args)=>render(...args)});
  const {walletMonth,walletScreen,selectWalletTab,settleWalletRecord,walletBalance,walletMoney,
    openedAt,openingDate,runWalletTask,syncWalletSalary,walletDebit,walletPaymentInfo,
    walletPaymentError,openWallet}=accountLedger;
  const modelSettingsApi=createModelSettings({phoneDialogs,systemLocale,systemText,route,view,esc,heading,headingAction,field,
    modelClient:(...args)=>modelClient(...args),
    textRequestFailure:(...args)=>textRequestFailure(...args),
    submitBudget:(...args)=>submitBudget(...args),
    voiceModelFields:(...args)=>voiceModelFields(...args),
    voiceAddressText:(...args)=>voiceAddressText(...args),
    voiceModelBody:(...args)=>voiceModelBody(...args),
    imageModelFields:(...args)=>imageModelFields(...args),
    imageModelBody:(...args)=>imageModelBody(...args),render:(...args)=>render(...args)},{
    get accountSettingsApi(){return accountSettingsApi}});
  const {coreGenerationKeys,coreModelRequest,voiceAPI,imageAPI,textPanel,voicePanel,imagePanel,
    modelPanels,loadModels,modelPage,coreModelAction,editCoreParameter,flushCoreParameters,
    submitConfiguration}=modelSettingsApi;
  const chatPlaybackApi=createChatPlayback({state:fields('settings messages'),route,view,cachedPictures,
    chatTimeline:(...args)=>chatTimeline(...args),
    chatStagedBubbles:(...args)=>chatStagedBubbles(...args),
    chatJobStatus:(...args)=>chatJobStatus(...args),
    playMessageVoice:(...args)=>playMessageVoice(...args),render:(...args)=>render(...args)},{
    get speechPlayer(){return speechPlayer}});
  const {chatPresentation,chatThreadContent,refreshChatThread,displayChatMessage,withdrawalNotice,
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
    worldbookContext:(...args)=>worldbookContext(...args),render:(...args)=>render(...args),
    go:(...args)=>go(...args),uuid,readImage:(...args)=>readImage(...args)},{
    get chatJobsApi(){return chatJobsApi}});
  const {forumText,forumActive,forumView,forumPeople,createForumData,forumData,saveForum,
    forumPerson,forumEngagement,forumRanges,forumCountries,forumPreferences,forumScreen,
    redrawForum,forumBack,deleteForumPost,showForumDelete,submitForum,clickForum}=forum;
  const chatJobsApi=createChatJobs({state:fields('settings messages'),systemLocale,systemText,route,view,esc,
    messages:(...args)=>messages(...args),
    eligibleChatContext:(...args)=>eligibleChatContext(...args),accountMode,
    messageQuotes:(...args)=>messageQuotes(...args),
    draftQuotes:(...args)=>draftQuotes(...args),updateQuotes:(...args)=>updateQuotes(...args),
    chatPresentation,chatPlaybackApi,
    replyToPrivateMessage:(...args)=>replyToPrivateMessage(...args),uiIcon,
    voiceAddressText:(...args)=>voiceAddressText(...args),uuid});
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
    voiceAddressText:(...args)=>voiceAddressText(...args),
    renderMusicFloat:(...args)=>renderMusicFloat(...args),remoteMusic,musicOnline,musicAPI,
    toggleMusicLike,musicCardTrack:(...args)=>musicCardTrack(...args),
    openMusicPanel:(...args)=>openMusicPanel(...args),
    updateRangeProgress:(...args)=>updateRangeProgress(...args),
    render:(...args)=>render(...args),go:(...args)=>go(...args),
    returnToMusicChat:(...args)=>returnToMusicChat(...args)},{
    get musicViewApi(){return musicViewApi},get musicShareApi(){return musicShareApi}});
  const {musicModes,musicCover,musicFiles,musicTracks,musicCommentReads,getNeteaseSong,
    applyNeteaseLyrics,musicIcon,musicPlayer,syncMusicCards,cancelMusicCard,playMusicCard,
    stopMusic,updateMusic,musicAction,performMusicAction,updateMusicStatus,importMusic,
    clickPlayer}=player;
  const {visibleInChat,messages,eligibleChatContext,modelConversation,chat}=createConversation({legacyStore,state:fields('shopping messages callHistory'),extras,systemLocale,systemText,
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
    chatPersona:(...args)=>chatPersona(...args),render:(...args)=>render(...args),
    go:(...args)=>go(...args),navigateBack:(...args)=>navigateBack(...args),uuid});
  const desktopUi=createHome({phoneDialogs,
    state:fields('cards roles coupleDesktopRoleId messages user desktopNotes desktopNotePlan','desktopPageCount appOrder desktopLayoutVersion appIconStyles'),
    apps,systemLocale,systemText,view,esc,role,name,avatar,button,heading,visibleInChat,save,
    localDay,peekClock,accountMode,habitButton:(...args)=>habitButton(...args),
    activePartner:(...args)=>activePartner(...args),
    daysTogether:(...args)=>daysTogether(...args),
    desktopNotePreview:(...args)=>desktopNotePreview(...args),
    refreshPlannedDesktopNote:(...args)=>refreshPlannedDesktopNote(...args),
    quoteText:(...args)=>quoteText(...args),uiIcon,
    voiceAddressText:(...args)=>voiceAddressText(...args),
    gardenText:(...args)=>gardenText(...args),
    refreshDailyInvitation:(...args)=>refreshDailyInvitation(...args),
    hideDesktopIconEdit:(...args)=>hideDesktopIconEdit(...args),
    shopDate:(...args)=>shopDate(...args),render:(...args)=>render(...args),
    desktopCardHeight:(...args)=>desktopCardHeight(...args)},{
    get habitsApi(){return habitsApi},get togetherSpace(){return togetherSpace}});
  const {habitWidgets,habitIds,desktopPageStart,desktopPageFor,desktopLayout,habitRing,
    changeDesktopPage,saveDesktopOrder,editDesktopIcon,desktopCardOrder,desktopChar,home,
    desktopBoard,clickHome}=desktopUi;
  const modelRequestsApi=createModelRequests({state:fields('settings desktopNotePlan couples user'),reportSaveFailure,systemLocale,esc,
    pic,localDay,accountMode,dailyZone:(...args)=>dailyZone(...args),chatReplyLanguages,
    voiceAddressText:(...args)=>voiceAddressText(...args),
    useBookStore:(...args)=>useBookStore(...args),uuid},{
    get memoryPage(){return memoryPage}});
  const {archiveModelOutput,modelClient,sceneDiagnostics,sceneBinding,recordSceneUsage,sceneUsage,
    requestGlobalText,textPersona,userPersona,userAvatarForModel,textResponseLanguage,
    textRequestFailure}=modelRequestsApi;
  const toolBindingApi=createToolBinding({phoneDialogs,state:fields('settings'),permissionNames,systemLocale,route,view,esc,role,
    button,accountMode,chatJobs,modelClient,settingToggle:(...args)=>settingToggle(...args),
    voiceAddressText:(...args)=>voiceAddressText(...args),uuid},{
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
    voiceAddressText:(...args)=>voiceAddressText(...args),
    notesEntries:(...args)=>notesEntries(...args),
    sharedBookForRole:(...args)=>sharedBookForRole(...args)},{
    get bookReader(){return bookReader}});
  const {dailyCharacterFailures,dailyUnknown,dailyPending,dailyChange,dailyZone,dailyDates,
    dailyMaterial,dailyHistory,hasDailyEntry,withDailyEntry,dailyRetryButtons,
    refreshCharacterDaily,requestCharacterDaily}=createDailyWork({legacyStore,state:fields('roles settings'),pageWrites,systemText,route,view,esc,role,
    modelConversation,archiveModelOutput,save,saveState,localDay,openedAt,accountMode,
    normalizeSchedule:(...args)=>normalizeSchedule(...args),
    parseCharacterSchedule:(...args)=>parseCharacterSchedule(...args),
    chatInsights:(...args)=>chatInsights(...args),chatJobs,requestGlobalText,
    textResponseLanguage,characterPersona:(...args)=>characterPersona(...args),
    refreshChatThread,voiceAddressText:(...args)=>voiceAddressText(...args),
    queueTimedCheck:(...args)=>queueTimedCheck(...args)},{
    get chatHistoryApi(){return chatHistoryApi}});
  const roleEditor=createCharacters({phoneDialogs,state:fields('roles messages posts'),permissionNames,systemText,route,view,
    esc,pic,role,name,avatar,button,heading,headingAction,menuKey,roleMenu,visibleInChat,save,
    saveState,field,quoteText:(...args)=>quoteText(...args),ownerRoleTools,hasForegroundTools,
    appToolPermissionRows,activeVoice:(...args)=>activeVoice(...args),uiIcon,voiceAPI,
    testRoleVoice:(...args)=>testRoleVoice(...args),
    musicChatPreview:(...args)=>musicChatPreview(...args),forumText,go:(...args)=>go(...args),
    uuid,readImage:(...args)=>readImage(...args),closeMenus:(...args)=>closeMenus(...args)});
  const {roleList,profileImagePicker,characterForm,roleVoice,profile,clickRole,clickCharacter,
    submitRole,importCharacter}=roleEditor;
  const speechPlayer=createSpeech({legacyStore,phoneDialogs,state:fields('messages couples roles settings'),
    syncChatWithdrawals:(...args)=>syncChatWithdrawals(...args),downloadBlob,voiceAPI,
    voiceAddressText:(...args)=>voiceAddressText(...args),
    requestVoice:(...args)=>requestVoice(...args),
    saveMessageVoice:(...args)=>saveMessageVoice(...args)});
  const {messageAudio,activeVoice,clearMessageAudio,voiceBlob,stopSpeech,playMessageVoice}=speechPlayer;
  const memoryData=fields('roles messages settings');
  const memoryPreview=createMemoryPreview({
  memoryHistory,view,phoneDialogs,legacyStore,systemLocale,esc,role,name,cachedPictures,
    avatar,headingAction,visibleInChat,messages,localDay,showChatSource:(...args)=>showChatSource(...args),messageSavedByUser:(...args)=>messageSavedByUser(...args),
    modelClient,sceneUsage,downloadBlob,uiIcon,render:(...args)=>render(...args),go:(...args)=>go(...args),openPage:(...args)=>openPage(...args),navigateBack:(...args)=>navigateBack(...args),
  route,
  hasScene:id=>sceneDiagnostics.has(id),conversation:()=>memoryData.messages,findRole:id=>memoryData.roles.find(item=>item.id===id),motionEnabled:()=>memoryData.settings.interfaceMotion
});
  const memoryPage={memoryPreview};
  const accountSettingsApi=createAccountSettings({phoneDialogs,state:fields('user roles'),pageWrites,systemLocale,systemFontSize,route,view,
    esc,pic,name,cachedPictures,button,heading,headingAction,accountMode,modelClient,uiIcon,
    chatComposerBusy:(...args)=>chatComposerBusy(...args),
    showMessageCard:(...args)=>showMessageCard(...args),render:(...args)=>render(...args),
    go:(...args)=>go(...args),openPage:(...args)=>openPage(...args),
    imageDataUrl:(...args)=>imageDataUrl(...args)});
  const {settingsHub}=accountSettingsApi;
  const {logAction,declinesSpending,removeDeclinedSpending,watchActions,activityReceipt,
    activitySummary,autoMediaSummary,offlineNoteSummary}=createActivity({legacyStore,systemLocale,esc,localDay,chatResults,
    budgetText:(...args)=>budgetText(...args)});
  const recordingApi=createRecording({route,view,textRequestFailure,voiceAPI,voicePanel,
    voiceDraft:(...args)=>voiceDraft(...args),voiceUpload:(...args)=>voiceUpload(...args)});
  const {chatRecordingDrafts,sttMicIcon,cancelSttRecording}=recordingApi;
  const {normalizeSchedule,parseCharacterSchedule,readCharacterActivity,currentCharacterSchedule}=createSchedule({localDay,voiceAddressText:(...args)=>voiceAddressText(...args)});
  const {gardenPlants,gardenSeedChoices,gardenJobs,gardenTasks,gardenWindow,gardenGoal,gardenNeed,
    gardenStart,gardenText,tendGarden,readGardenTasks,recordGardenCare,gardenPlant,
    gardenScreen,refreshGarden,gardenAction,submitJournal}=createGarden({state:fields('couples togetherRoleId roles settings'),systemLocale,localizeUI,view,esc,
    pic,name,cachedPictures,save,localDay,openedAt,requestGlobalText,textResponseLanguage,
    harvestSharedPlant:(...args)=>harvestSharedPlant(...args),
    characterPersona:(...args)=>characterPersona(...args),
    generateAppImage:(...args)=>generateAppImage(...args),
    couplePanel:(...args)=>couplePanel(...args),render:(...args)=>render(...args)},{
    get togetherSpace(){return togetherSpace}});
  const phoneAccessApi=createPhoneAccess({state:fields('settings posts forum'),apps,systemText,view,esc,save,walletBalance,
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
  const chatHistoryApi=createChatHistory({legacyStore,phoneDialogs,state:fields('roles messages'),systemLocale,systemText,
    showTemporaryDialog,route,view,esc,pic,role,name,cachedPictures,visibleInChat,messages,
    localDay,archiveClock,walletMoney,accountMode,currentCharacterSchedule,hasDailyEntry,
    dailyRetryButtons,renderBubble:(...args)=>renderBubble(...args),chatResults,modelClient,
    refreshChatThread,uiIcon,voiceAddressText:(...args)=>voiceAddressText(...args),
    notesEntries:(...args)=>notesEntries(...args),go:(...args)=>go(...args),uuid});
  const {chatQuoteDrafts,quoteUnavailable,withdrawnLabel,quoteText,liveQuoteSource,messageQuotes,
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
    messageSavedByUser:(...args)=>messageSavedByUser(...args),voiceBlob,stopSpeech,
    playMessageVoice,uiIcon,voiceAddressText:(...args)=>voiceAddressText(...args),
    voiceUpload:(...args)=>voiceUpload(...args),gardenText,gardenScreen,gardenAction,
    togetherInvitationHTML:(...args)=>togetherInvitationHTML(...args),
    finishTogetherInvitation:(...args)=>finishTogetherInvitation(...args),
    render:(...args)=>render(...args),uuid,imageDataUrl});
  const {coupleAwards,couplePanel,showCouplePanel,togetherHeat,coupleScreen,saveMessageVoice,
    toggleCoupleMessage,clickTogether,submitKeepsake}=togetherSpace;
  const invitationsApi=createInvitations({legacyStore,state:fields('roles togetherRoleId couples messages'),systemLocale,
    systemEnglish,systemText,route,view,esc,pic,name,avatar,save,localDay,accountMode,
    managedTasks,requestGlobalText,textPersona,textResponseLanguage,textRequestFailure,
    characterPersona:(...args)=>characterPersona(...args),
    recentCharText:(...args)=>recentCharText(...args),coreModelRequest,togetherSpace,
    gardenText,render:(...args)=>render(...args),uuid,readImage});
  const {refreshDailyInvitation,togetherInvitationHTML,finishTogetherInvitation,sendTogetherReply,
    changeInvitationPhoto}=invitationsApi;
  const bookReader=createReader({legacyStore,state:fields('settings roles'),pageWrites,reportSaveFailure,systemLocale,
    localizeUI,showTemporaryDialog,route,view,esc,pic,role,name,cachedPictures,avatar,
    headingAction,save,managedTasks,appToolText,requestGlobalText,textResponseLanguage,
    textRequestFailure,characterPersona:(...args)=>characterPersona(...args),
    worldbookContext:(...args)=>worldbookContext(...args),
    updateRangeProgress:(...args)=>updateRangeProgress(...args),
    render:(...args)=>render(...args),uuid});
  const {bookActive,deletingBooks,useBookStore,imageSignature,bookScreen,renderBookView,
    bookProgressKey,sharedBookForRole,sharedReadingContext,leaveReadingBubble,mountBookReader,
    bookAction}=bookReader;
  const {trailGames,canInviteTrail,trailRequest,trailCard,trailScreen,syncTrail,trailClick}=createTrail({state:fields('settings roles messages'),systemLocale,route,view,esc,role,name,heading,
    hasForegroundTools,toolBindingApi,appToolGranted,restoreAppToolBinding,modelClient,
    voiceAddressText:(...args)=>voiceAddressText(...args),render:(...args)=>render(...args),
    go:(...args)=>go(...args)});
  const {shopCatalog,shop,shopActive,shopData,shopTotal,shopDate,shopDeliveryMs,shopDeliveredStage,
    shopDeliveryStage,isSelfShopOrder,needsArrival,shopChatCard,updateShopOrders,shopScreen,
    shopAction,submitShop}=createShopping({state:fields('roles user','shopping'),systemLocale,systemText,route,view,esc,pic,role,
    name,messages,eligibleChatContext,save,saveState,walletRollback,runWalletTask,walletDebit,
    walletPaymentInfo,walletPaymentError,requestGlobalText,textRequestFailure,generateAppImage,
    uiIcon,imageAPI,voiceAddressText:(...args)=>voiceAddressText(...args),
    requiresArrivalConfirmation:(...args)=>requiresArrivalConfirmation(...args),
    arrivalButton:(...args)=>arrivalButton(...args),
    completeDeliveries:(...args)=>completeDeliveries(...args),
    itemArt:(...args)=>itemArt(...args),itemChatCard:(...args)=>itemChatCard(...args),
    storeSearch:(...args)=>storeSearch(...args),storeHeader:(...args)=>storeHeader(...args),
    render:(...args)=>render(...args),uuid});
  const inspector=createInspection({phoneDialogs,
    state:fields('shopping deliveryOrders wallet roles messages','inspectedPhones reelSaves inspectCards inspectLikes inspectSent bookNotes'),
    systemLocale,systemText,localizeUI,route,view,esc,pic,name,avatar,backIcon,heading,
    messages,eligibleChatContext,save,localDay,peekClock,
    calendarEntries:(...args)=>calendarEntries(...args),requestGlobalText,textResponseLanguage,
    textRequestFailure,characterPersona:(...args)=>characterPersona(...args),generateAppImage,
    uiIcon,imageAPI,voiceAddressText:(...args)=>voiceAddressText(...args),
    deliveryMoney:(...args)=>deliveryMoney(...args),render:(...args)=>render(...args),uuid});
  const {inspected,phoneText,phoneList,phoneActive,phoneNews,roleAccount,rolePosting,
    inspectPhoneScreen,updatePeekVisit,openPeekPicker,inspectPhoneAction,submitPhoneSearch,
    submitInspected}=inspector;
  const orders=createDelivery({state:fields('generatedDeliveryShops deliveryNames roles shopping','messages deliveryOrders'),
    systemLocale,route,view,esc,pic,name,cachedPictures,avatar,backIcon,save,saveState,
    openedAt,walletRollback,runWalletTask,walletDebit,walletPaymentInfo,walletPaymentError,
    renderBubble:(...args)=>renderBubble(...args),requestGlobalText,textRequestFailure,uiIcon,
    phoneText,phoneList,shopActive,needsArrival,render:(...args)=>render(...args),uuid});
  const {deliveryShops,delivery,deliveryStatuses,deliveryOrder,deliveryOrders,deliveryMoney,
    deliveryStore,deliveryName,deliveryItems,requiresArrivalConfirmation,arrivalButton,
    startDelivery,completeDeliveries,giftLid,itemArt,itemChatCard,deliveryChatCard,
    decideDeliveryOrder,deliveryCart,storeSearch,storeHeader,deliveryScreen,deliveryAction,
    filterDelivery,submitDelivery,changePayment}=orders;
  const {giftMenu,backgroundAppTools,registerShopNoteTools,sendCatalogGift}=createGiftTools({legacyStore,
    state:fields('notes note messages generatedDeliveryShops shopping wallet deliveryOrders user'),
    pageWrites,route,appToolText,approvePrivateAction,privateNotes,declinesSpending,
    voiceAddressText:(...args)=>voiceAddressText(...args),deliveryShops,deliveryOrder,
    deliveryOrders,deliveryStore,deliveryName,deliveryItems,startDelivery,deliveryCart,
    rolePosting,commitAppToolFields,shopCatalog,shopTotal,shopDeliveryMs,shopDeliveryStage,
    notesEntries:(...args)=>notesEntries(...args),uuid});
  const {privateListening,registerMusicChatTools,prepareListeningChoice,attachListeningChoice,
    acceptListeningCard,applySharedMusic}=createListening({phoneDialogs,legacyStore,state:fields('settings messages sharedMusicPlaylists'),
    pageWrites,route,role,name,hasForegroundTools,toolBindingApi,appToolGranted,
    restoreAppToolBinding,appToolText,chatJobs,modelClient,
    voiceAddressText:(...args)=>voiceAddressText(...args),player,likeUpdates,musicLibraryApi,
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
    sharedGardenVersion:(...args)=>sharedGardenVersion(...args),
    commitSharedGarden:(...args)=>commitSharedGarden(...args),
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
    prepareTurnHandlers,declinedToolNotice,turnStatus}=createTurnActions({legacyStore,state:fields('notes note couples events settings shopping wallet'),pageWrites,
    systemText,route,role,localDay,toolBindingApi,appToolGranted,appToolText,
    approvePrivateAction,privateNotes,validAgreementTitle,calendarSlotValid,matchingAgreements,
    requireCalendarReceipt,modelClient,declinesGarden:(...args)=>declinesGarden(...args),
    savedCouple:(...args)=>savedCouple(...args),
    sharedGardenChoices:(...args)=>sharedGardenChoices(...args),
    canAskTogether:(...args)=>canAskTogether(...args),logAction,watchActions,
    voiceAddressText:(...args)=>voiceAddressText(...args),gardenTasks,gardenWindow,gardenGoal,
    gardenNeed,gardenStart,gardenText,deliveryOrder,deliveryCart,roleAccount,
    commitAppToolFields,shopCatalog,giftMenu,backgroundAppTools,
    notesEntries:(...args)=>notesEntries(...args)});
  const musicShareApi=createMusicShare({phoneDialogs,state:fields('roles settings messages sharedMusicPlaylists'),pageWrites,
    systemText,localizeUI,showTemporaryDialog,pending,view,esc,role,name,avatar,saveState,
    withdrawnLabel,hasForegroundTools,toolBindingApi,managedTasks,appToolGranted,appToolText,
    privateRoleFlag,musicQuoteHTML:(...args)=>musicQuoteHTML(...args),
    musicShareCardHTML:(...args)=>musicShareCardHTML(...args),
    replyToPrivateMessage:(...args)=>replyToPrivateMessage(...args),
    voiceAddressText:(...args)=>voiceAddressText(...args),musicModes,player,musicAPI,
    musicCover,musicTracks,musicCommentReads,getNeteaseSong,musicIcon,musicAction,
    commitAppToolFields,applySharedMusic,performMusicAction,go:(...args)=>go(...args),uuid},{
    get musicViewApi(){return musicViewApi}});
  const {hasMusicJudgment,rememberMusicJudgment,sharedPlaybackContext,prepareMusicShare,
    saveMusicShare,musicCardCover,musicCardSong,musicCardTrack,musicChatPreview,musicShareText,
    finishMusicShare,shareContacts,openMusicShare,openMusicPanel}=musicShareApi;
  const musicViewApi=createMusicView({state:fields('settings musicImport roles'),systemLocale,systemText,localizeUI,
    showTemporaryDialog,route,view,esc,name,localDay,
    voiceAddressText:(...args)=>voiceAddressText(...args),player,musicLibraryApi,musicOnline,
    musicAPI,loadLikedSongs,updateMusicLike,
    setupNeteaseAccount:(...args)=>setupNeteaseAccount(...args),musicFiles,musicTracks,
    musicShareApi,applyNeteaseLyrics,musicIcon,musicPlayer,openMusicShare,stopMusic,
    updateMusic,performMusicAction,go:(...args)=>go(...args),
    navigateBack:(...args)=>navigateBack(...args),
    returnToMusicChat:(...args)=>returnToMusicChat(...args)});
  const {musicApp}=musicViewApi;
  const voiceSettingsApi=createVoiceSettings({phoneDialogs,systemLocale,route,view,esc,archiveModelOutput,textRequestFailure,
    activeVoice,voiceAPI,voicePanel,loadModels,sttMicIcon,render:(...args)=>render(...args)});
  const {voiceModelFields,voiceAddressText,voiceDraft,voiceModelAction,voiceModelBody,
    testRoleVoice,requestVoice,voiceUpload,transcribeVoice,changeProtocol}=voiceSettingsApi;
  const {calendarMonthEvents,calendarEntries,upcomingCalendar,calendarScreen,eventScreen,
    newCalendarEvent,saveManualEntry,clickCalendar,submitEvent,changePicker}=createCalendar({phoneDialogs,state:fields('roles events couples messages'),systemLocale,systemText,route,
    historyStack,esc,name,avatar,heading,headingAction,saveState,localDay,
    relationshipDate:(...args)=>relationshipDate(...args),field,readCharacterActivity,
    showChatSource,voiceAddressText,render:(...args)=>render(...args),
    go:(...args)=>go(...args),openPage:(...args)=>openPage(...args),uuid});
  const habitsApi=createHabits({state:fields('settings roles','habitCheckins habitWakeups messages'),pageWrites,
    systemLocale,systemText,showTemporaryDialog,route,view,esc,save,localDay,accountMode,
    barPending,habitWidgets,habitIds,habitRing,desktopChar,chatJobs,modelClient,
    requestGlobalText,textResponseLanguage,chatPersona:(...args)=>chatPersona(...args),
    recentCharText:(...args)=>recentCharText(...args),
    showIncomingMessage:(...args)=>showIncomingMessage(...args),
    senseSteps:(...args)=>senseSteps(...args),coreModelRequest,voiceAddressText,
    render:(...args)=>render(...args),go:(...args)=>go(...args),uuid,
    queueTimedCheck:(...args)=>queueTimedCheck(...args)});
  const {habitRecord,habitChatContext,habitButton,showHabitUndo,undoHabit,pendingHabitWakeup,
    senseContact,flushHabitWakeup,openHabitSteps,linkedSteps,clickHabit}=habitsApi;
  const {activePartner,relationshipDate,saveRelationshipDate,daysTogether,clickAnniversary}=createRelationships({state:fields('couples roles','togetherRoleId'),save,localDay,appToolLocalDate,
    togetherSpace,go:(...args)=>go(...args)});
  const desktopNotesApi=createDesktopNotes({legacyStore,removeDesktopPlan,state:fields('roles','desktopNotePlan desktopNotes'),route,
    view,esc,name,messages,eligibleChatContext,save,localDay,accountMode,desktopUi,desktopChar,
    managedTasks,requestGlobalText,textResponseLanguage,textRequestFailure,
    characterPersona:(...args)=>characterPersona(...args),
    recentCharText:(...args)=>recentCharText(...args),coreModelRequest,gardenText,
    render:(...args)=>render(...args),uuid});
  const {desktopNotePreview,parsePlannedNote,refreshPlannedDesktopNote}=desktopNotesApi;
  const {dailyFeedback,writeDailyManually,openCharacterDiary}=createDiary({phoneDialogs,systemText,esc,role,name,modelConversation,localDay,accountMode,
    orderedDiaries,dailyUnknown,dailyPending,dailyDates,dailyMaterial,dailyHistory,
    requestCharacterDaily,uiIcon,voiceAddressText});
  const {commitPrivateAction}=createPrivateActions({legacyStore,state:fields('notes note events couples settings posts'),pageWrites,
    systemText,role,name,choosePrivateItem,approvePrivateAction,privateNote,
    validAgreementTitle,calendarSlotValid,matchingAgreements,requireCalendarReceipt,
    savedCouple:(...args)=>savedCouple(...args),
    canViewMoment:(...args)=>canViewMoment(...args),voiceAddressText,gardenWindow,gardenGoal,
    gardenNeed,gardenStart,tendGarden,commitAppToolFields,
    notesEntries:(...args)=>notesEntries(...args),uuid});
  const {userProfile,identityCards,clickIdentity}=createIdentity({legacyStore,phoneDialogs,state:fields('user'),route,view,esc,avatar,heading,saveState,
    field,profileImagePicker,uiIcon,forumText,render:(...args)=>render(...args),uuid,
    imageDataUrl,readImage});
  const {messageSavedByUser,savedHeart,musicQuoteHTML,musicInvitePresentation,musicShareCardHTML,
    renderBubble,defaultReactions,savedReactions,reactionButtons}=createBubbles({state:fields('couples messages settings roles'),systemLocale,systemText,esc,pic,name,
    walletMoney,amber,withdrawnLabel,messageQuotes,chatDeliveryStatus,displayChatMessage,
    uiIcon,voiceAddressText,sttMicIcon,deliveryOrder,giftLid,deliveryChatCard,player,
    musicTracks,musicIcon,musicCardCover,musicCardTrack,shopData,shopChatCard,
    toysInviteCard:(...args)=>toysInviteCard(...args),trailCard,
    chatGiftMedia:(...args)=>chatGiftMedia(...args),
    formatCallDuration:(...args)=>formatCallDuration(...args)});
  const {declinesGarden,savedCouple,sharedGardenVersion,sharedGardenChoices,canAskTogether,
    harvestSharedPlant,commitSharedGarden,registerCoupleReadingTools}=createCoupleTools({legacyStore,state:fields('couples togetherRoleId messages roles'),pageWrites,route,role,
    messages,localDay,relationshipDate,approvePrivateAction,chatJobs,modelClient,
    privateTurnChoices,voiceAddressText,gardenPlants,gardenSeedChoices,gardenJobs,gardenGoal,
    recordGardenCare,coupleAwards,togetherHeat,invitationsApi,commitAppToolFields,
    deletingBooks});
  const {clearWithdrawnMedia,syncChatWithdrawals}=createWithdrawals({legacyStore,state:fields('','user messages'),pageWrites,route,view,chatQuoteDrafts,
    draftQuotes,updateQuotes,chatJobs,chatResults,modelRequestsApi,stopChatJob,
    rememberChatFailure,refreshChatThread,clearMessageAudio,imagesApi,sceneRowIds,
    render:(...args)=>render(...args)});
  const {chatPersona,characterPersona}=createPersona({name,userPersona});
  const {taskTextHash,applyChatQuotes,refreshRecoveredChat,recoverAccountTask}=createTaskRecovery({legacyStore,
    state:fields('roles messages desktopNotePlan desktopNotes togetherRoleId couples settings'),
    route,pending,view,name,cachedPictures,localDay,desktopNotePreview,parsePlannedNote,
    chatTimeline,dailyChange,dailyZone,chatResults,modelClient,rememberChatFailure,chatResult,
    chatThreadContent,withdrawalNotice,saveRecoveredTask,
    recoverCharMedia:(...args)=>recoverCharMedia(...args),
    showIncomingMessage:(...args)=>showIncomingMessage(...args),togetherSpace,
    render:(...args)=>render(...args),uuid},{
    get timedWorkApi(){return timedWorkApi}});
  const {replyToPrivateMessage}=createPrivateReply({legacyStore,state:fields('roles callHistory settings','messages'),route,pending,view,
    messages,eligibleChatContext,archiveModelOutput,save,saveState,localDay,sampleLocalTime,
    accountMode,amber,habitChatContext,readCharacterActivity,dailyChange,dailyZone,
    memoryPreview,hasForegroundTools,toolBindingApi,managedTasks,appToolGranted,
    readAppFeatureCapabilities,appToolRequest,restoreAppToolBinding,appToolHandlers,
    defaultReactions,chatJobs,chatResults,avatarAttempts,avatarChangeEnabled,modelClient,
    userAvatarForModel,textRequestFailure,chatReplyLanguages,changedChatApps,characterCatalog,
    privateTurnChoices,calendarWriteRequest,applyTurnChoices,prepareTurnHandlers,
    declinedToolNotice,turnStatus,rememberChatFailure,clearWithdrawnMedia,syncChatWithdrawals,
    chatPersona,chatPlaybackApi,withdrawalNotice,applyChatQuotes,presentChatReplies,
    renderChatReply,playCompletedVoice,
    completeCharAvatar:(...args)=>completeCharAvatar(...args),
    charMediaEnabled:(...args)=>charMediaEnabled(...args),
    completeCharMedia:(...args)=>completeCharMedia(...args),clearMessageAudio,logAction,
    removeDeclinedSpending,activityReceipt,
    showIncomingMessage:(...args)=>showIncomingMessage(...args),reversePeekAllows,
    passivePhoneApps,authorizedPhonePreview,
    prepareCharacterWeather:(...args)=>prepareCharacterWeather(...args),voiceAddressText,
    privateListening,prepareListeningChoice,attachListeningChoice,rememberMusicJudgment,
    sharedPlaybackContext,prepareMusicShare,saveMusicShare,
    canOfferToys:(...args)=>canOfferToys(...args),
    attachToysInvitation:(...args)=>attachToysInvitation(...args),
    worldbookContext:(...args)=>worldbookContext(...args),sharedBookForRole,
    sharedReadingContext,trailGames,canInviteTrail,trailRequest,
    render:(...args)=>render(...args),uuid,
    mayOfferAgentCall:(...args)=>mayOfferAgentCall(...args),
    showAgentVoiceCall:(...args)=>showAgentVoiceCall(...args)});
  const {completeCharAvatar,charMediaEnabled,saveChatPhoto,recoverCharMedia,completeCharMedia}=createReplyMedia({legacyStore,state:fields('roles settings','messages'),pageWrites,route,pic,save,
    managedTasks,chatJobs,avatarAttempts,avatarChangeEnabled,modelClient,textRequestFailure,
    taskTextHash,saveRecoveredTask,refreshRecoveredChat,generateAppImage,voiceAPI,requestVoice,
    voiceUpload,uuid});
  const {openChatBubble,messageMenu}=createMessageActions({phoneDialogs,legacyStore,state:fields('settings','messages'),systemLocale,systemText,
    showTemporaryDialog,route,view,esc,pic,messages,save,walletMoney,newCalendarEvent,
    chatQuoteDrafts,quoteUnavailable,quoteText,draftQuotes,addChatQuote,readOnlyQuoteMenu,
    memoryPreview,messageSavedByUser,savedHeart,savedReactions,reactionButtons,chatJobs,
    chatResults,chatStaged,modelClient,textRequestFailure,stopChatJob,rememberChatFailure,
    clearWithdrawnMedia,withdrawalNotice,replyToPrivateMessage,saveChatPhoto,clearMessageAudio,
    voiceBlob,downloadBlob,imagesApi,sceneRowIds,generateMessageImage,generateChatScene,
    generateAppImage,uiIcon,voiceAddressText,saveMessageVoice,toggleCoupleMessage,
    musicShareText,render:(...args)=>render(...args),uuid});
  const {canViewMoment,composeMoment,momentAuthor,normalizedComment,momentComments,recentCharText,
    refreshMoments,feed,clickLike,submitMoment,changeMoment}=createMoments({state:fields('roles user settings','posts'),systemLocale,route,historyStack,view,esc,pic,
    role,name,avatar,backIcon,messages,eligibleChatContext,save,saveManualEntry,desktopChar,
    field,requestGlobalText,textPersona,textResponseLanguage,textRequestFailure,
    characterPersona,generateAppImage,uiIcon,render:(...args)=>render(...args),
    openPage:(...args)=>openPage(...args),uuid,readImage,
    showMomentPhoto:(...args)=>showMomentPhoto(...args)});
  const senseApi=createSense({phoneDialogs,state:fields('settings'),systemLocale,systemText,route,view,esc,backIcon,
    save,localDay,habitWidgets,habitIds,habitsApi,habitRecord,habitButton,
    locationRequest:(...args)=>locationRequest(...args),coreModelRequest,voiceAddressText});
  const {senseSteps,senseDashboard,senseSetting,refreshSense,mountSense,manageSense}=senseApi;
  const {settingToggle,applySystemFont,fontFamilySettings,settings,applyTheme,appearance,
    personalPreference,stickerImportHint,stickerManagement,general,behavior,clickWallpaper,
    clickAppearance,changeWallpaper,changePreference}=createPreferences({phoneDialogs,state:fields('settings'),colors,optionGroups,systemLanguages,systemLocale,
    standardFontSize,systemFontSize,systemText,route,view,esc,pic,role,cachedPictures,button,
    heading,headingAction,infoBubble,save,accountMode,hasForegroundTools,restoreAppToolBinding,
    invalidateAppToolBinding,cancelAvatarChanges,modelClient,uiIcon,
    budgetText:(...args)=>budgetText(...args),settingsHub,reversePeekSettings,
    weatherSetting:(...args)=>weatherSetting(...args),coreGenerationKeys,textPanel,loadModels,
    modelSettingsApi,voiceAddressText,musicShareApi,
    applyAccent:(...args)=>applyAccent(...args),render:(...args)=>render(...args),readImage});
  const {budgetText,budgetRequest,ownerBudgetPage,submitBudget}=createBilling({phoneDialogs,state:fields('roles'),pageWrites,systemLocale,route,esc,name,heading,
    settingToggle,activitySummary,autoMediaSummary,offlineNoteSummary,coreModelRequest,
    render:(...args)=>render(...args)});
  const {dismissIncoming,chatComposerBusy,showIncomingMessage,showMessageCard}=createNotifications({state:fields('roles'),systemLocale,route,pending,view,quoteText,draftQuotes,chatStaged,
    settingsHub,voiceAddressText,recordingApi,chatRecordingDrafts});
  const {locationRequest,prepareCharacterWeather,weatherSetting,saveWeatherLocation,
    locateForWeather,updateWeather}=createWeather({state:fields('settings roles'),systemLocale,route,view,esc,role,name,infoBubble,save,
    accountMode,textRequestFailure,coreModelRequest,render:(...args)=>render(...args),uuid});
  const imageSettingsApi=createImageSettings({phoneDialogs,route,view,esc,textRequestFailure,requestAppImage,imageAPI,imagePanel,
    loadModels,voiceAddressText,render:(...args)=>render(...args)});
  const {imageModelFields,imageModelAction,imageModelBody}=imageSettingsApi;
  const {renderMusicFloat,hideDesktopIconEdit,clickAfterDrag}=createLayoutGestures({state:fields('appOrder desktopLayoutVersion desktopPageCount','musicFloatPosition'),route,
    view,save,desktopPageStart,desktopPageFor,desktopLayout,desktopUi,changeDesktopPage,
    saveDesktopOrder,editDesktopIcon,showHabitUndo,player,musicIcon,
    render:(...args)=>render(...args)});
  const {setupNeteaseAccount}=createMusicAccount({systemLocale,systemText,musicLibraryApi,remoteMusic,musicAPI,musicApp});
  const {notesEntries,notesScreen,openNoteEditor,filterNotes,clickNote}=createNotes({phoneDialogs,state:fields('note','notes'),systemLocale,localizeUI,view,esc,headingAction,
    save,localDay,uiIcon,voiceAddressText,render:(...args)=>render(...args),uuid});
  const toysApi=createToys({legacyStore,phoneDialogs,state:fields('settings messages roles'),systemLocale,route,
    pending,view,esc,role,name,avatar,heading,headingAction,pageWrites,save,privateRoleFlag,
    requestGlobalText,textRequestFailure,characterPersona,commitAppToolFields,
    worldbookContext:(...args)=>worldbookContext(...args),render:(...args)=>render(...args),
    go:(...args)=>go(...args),navigateBack:(...args)=>navigateBack(...args),uuid});
  const {toysText,canOfferToys,attachToysInvitation,toysInviteCard,answerToysInvitation,toysActive,
    closeToys,toysScreen,sendToysMessage,toysAction}=toysApi;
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
    render:(...args)=>render(...args),uuid});
  const {activeWorldbook,worldbookContext,worldbookScreen,worldbookAction}=worldbookApi;
  const {applyAccent,applyTransparency,updateRangeProgress,fitChatViewport,memoryStyles}=createAppearance({route,view});
  const controlsApi=createControls({systemText,view,changeAppBatch,uiIcon});
  const {setChatExtras,closeFloatingSelect,closeMenus}=controlsApi;
  const momentActionsApi=createMomentActions({phoneDialogs,state:fields('posts'),route,view,pic,name,cachedPictures,save,momentAuthor,
    normalizedComment,momentComments,refreshMoments,render:(...args)=>render(...args)});
  const {momentDeleteDialog,showMomentCommentActions,showMomentPhoto,clickMoment}=momentActionsApi;
  const {heldVoiceButtons}=createPressEvents({state:fields('messages'),speechPlayer,view,stageChatText,openChatBubble,messageMenu,
    showForumDelete,momentDeleteDialog,momentActionsApi,showMomentCommentActions});
  createClicks({go:(...args)=>go(...args),closeMenus,clickThread:(...args)=>clickThread(...args),
    clickCard:(...args)=>clickCard(...args),clickWidget:(...args)=>clickWidget(...args),
    clickAfterDrag,clickForum,clickRole,clickIdentity,
    clickShortcut:(...args)=>clickShortcut(...args),clickNote,clickHabit,clickHome,clickPlayer,
    clickApp:(...args)=>clickApp(...args),clickTogether,clickCalendar,clickWallpaper,
    clickMoment,clickCharacter,clickBackOrOpen:(...args)=>clickBackOrOpen(...args),
    clickExtra:(...args)=>clickExtra(...args),clickInstall:(...args)=>clickInstall(...args),
    clickJob:(...args)=>clickJob(...args),clickAppearance,clickAnniversary,clickLike});
  const {chatGiftMedia,showChatGifts}=createChatGifts({state:fields('shopping messages'),systemLocale,systemText,route,esc,pic,cachedPictures,
    save,itemArt,shopDeliveredStage,shopDeliveryStage,render:(...args)=>render(...args)});
  const {chatBackdrop,formatCallDuration,mayOfferAgentCall,showAgentVoiceCall,openVoiceCall}=createCalls({state:fields('settings roles messages','callHistory'),systemLocale,route,view,esc,pic,
    name,avatar,modelConversation,save,accountMode,dailyChange,requestGlobalText,
    textRequestFailure,characterPersona,stopSpeech,uiIcon,voiceAPI,recordingApi,requestVoice,
    transcribeVoice,render:(...args)=>render(...args),uuid,controlsApi,closeFloatingSelect});
  const {openChatExtra,giveSimulatedGift}=createChatExtras({legacyStore,state:fields('messages settings roles wallet'),pageWrites,systemLocale,
    systemText,route,view,pic,role,name,cachedPictures,infoBubble,save,settleWalletRecord,
    walletMoney,walletRollback,runWalletTask,walletDebit,amber,uiIcon,stickerImportHint,
    rolePosting,player,musicApp,commitAppToolFields,shop,toysApi,
    render:(...args)=>render(...args),go:(...args)=>go(...args),uuid,readImage,setChatExtras,
    showChatGifts,openVoiceCall});
  createInputEvents({route,view,esc,messages,changeRolePermission,changeAppBatch,changeAppToolPermission,
    editCoreParameter,filterDelivery,importMusic,forumView,applyAccent,applyTransparency,
    updateRangeProgress,filterNotes,updateWeather,changeProtocol,changePayment,
    changeInvitationPhoto,changePicker,changeWallpaper,changeMoment,changePeek,
    changePreference,importCharacter});
  createForms({phoneDialogs,view,save,modelPanels,sendTogetherReply,sendToysMessage,submitForum,
    render:(...args)=>render(...args),submitConfiguration,submitShop,submitJournal,
    submitPhoneSearch,submitDelivery,submitInspected,submitRole,
    submitChat:(...args)=>submitChat(...args),submitMoment,submitKeepsake,submitEvent});
  const {desktopCardHeight}=createDesktopGestures({state:fields('settings','cards'),route,view,save,changeDesktopPage,desktopCardOrder,
    openHabitSteps,linkedSteps,render:(...args)=>render(...args)});
  createHistory({phoneDialogs,route,view,navigateBack:(...args)=>navigateBack(...args),controlsApi,
    closeFloatingSelect,closeMenus});
  const {checkAccountContact}=createAccountContact({state:fields('couples messages roles settings'),pageWrites,accountMode,barPending,
    habitsApi,pendingHabitWakeup,senseContact,flushHabitWakeup,parseCharacterSchedule,
    requestCharacterDaily,toolBindingApi,appToolGranted,chatJobs,modelClient,declinesGarden,
    showIncomingMessage,coreModelRequest,gardenWindow,gardenGoal,gardenNeed,gardenStart,
    tendGarden,commitAppToolFields,notesEntries,render:(...args)=>render(...args),
    mayOfferAgentCall,showAgentVoiceCall});
  const {clickThread,clickCard,clickExtra,clickJob}=createChatClicks({phoneDialogs,state:fields('messages'),showTemporaryDialog,route,speechPlayer,view,role,
    localDay,chatHistoryApi,draftQuotes,updateQuotes,locateChatQuote,archivedQuoteMenu,
    loadEarlierChat,historyDiagnostic,extendLiveChat,dailyFeedback,writeDailyManually,
    openCharacterDiary,dailyUnknown,refreshCharacterDaily,memoryPreview,chatResults,
    stopChatJob,retryChat,openChatBubble,playMessageVoice,coreModelAction,voiceAddressText,
    voiceModelAction,imageModelAction,acceptListeningCard,playMusicCard,notesEntries,
    openNoteEditor,answerToysInvitation,trailClick,setChatExtras,closeMenus,heldVoiceButtons,
    openChatExtra});
  const {clickWidget,clickShortcut,clickApp,clickBackOrOpen}=createHomeActions({reportSaveFailure,view,selectWalletTab,accountLedger,undoHabit,updateReversePeek,
    saveWeatherLocation,locateForWeather,refreshSense,manageSense,decideDeliveryOrder,
    deliveryAction,openPeekPicker,inspectPhoneAction,shopAction,toysAction,activeWorldbook,
    worldbookAction,bookActive,bookAction,render:(...args)=>render(...args),
    navigateBack:(...args)=>navigateBack(...args)});
  const {clickInstall}=createInstall({takeInstallPrompt,systemLocale,view});
  const {submitChat}=createChatSubmit({state:fields('roles','messages'),route,pending,save,accountMode,chatQuoteDrafts,
    liveQuoteSource,draftQuotes,dailyChange,chatStaged,retryChat,chatPlaybackApi,
    replyToPrivateMessage,chatRecordingDrafts,render:(...args)=>render(...args),uuid});
  const {render}=createRender({state:fields('appOrder desktopLayoutVersion desktopPageCount settings messages'),colors,
    systemLocale,systemFontSize,syncLanguage,route,voiceSettingsApi,view,dock,esc,
    cachedPictures,button,heading,headingAction,tick:(...args)=>tick(...args),walletScreen,
    accountLedger,calendarScreen,eventScreen,accountMode,amber,desktopLayout,desktopUi,home,
    desktopBoard,roleList,characterForm,roleVoice,chatHistoryApi,emptyArchive,memoryPreview,
    profile,userProfile,identityCards,chatJobs,chatPlaybackApi,chat,uiIcon,composeMoment,feed,
    applySystemFont,fontFamilySettings,ownerBudgetPage,settingsHub,settings,applyTheme,
    appearance,personalPreference,stickerManagement,general,senseDashboard,senseSetting,
    mountSense,behavior,textPanel,voicePanel,imagePanel,modelPage,voiceAddressText,
    recordingApi,cancelSttRecording,togetherSpace,showCouplePanel,coupleScreen,delivery,
    deliveryScreen,filterDelivery,inspected,phoneActive,inspectPhoneScreen,renderMusicFloat,
    musicApp,player,syncMusicCards,cancelMusicCard,shopActive,shopData,shopScreen,notesScreen,
    toysApi,toysActive,toysScreen,forumActive,forumScreen,worldbookScreen,bookActive,
    bookReader,bookScreen,mountBookReader,trailScreen,syncTrail,applyAccent,applyTransparency,
    updateRangeProgress,fitChatViewport,memoryStyles,go:(...args)=>go(...args),chatBackdrop});
  const {go,openPage,navigateBack,returnToMusicChat}=createNavigation({phoneDialogs,apps,route,historyStack,roleEditor,view,role,openWallet,accountMode,amber,
    memoryPreview,toolBindingApi,restoreAppToolBinding,leaveAppToolRole,stopSpeech,
    budgetRequest,dismissIncoming,settingsHub,textPanel,imagePanel,modelPanels,loadModels,
    modelSettingsApi,flushCoreParameters,voiceAddressText,imageSettingsApi,togetherSpace,
    delivery,inspected,inspector,updatePeekVisit,player,musicApp,stopMusic,toysText,toysApi,
    toysActive,closeToys,forumActive,forumView,forumBack,worldbookApi,activeWorldbook,
    bookActive,bookReader,renderBookView,render,uuid});
  const timedWorkApi=createTimedWork({state:fields('desktopNotePlan couples togetherRoleId'),pageWrites,systemLocale,route,view,
    role,localDay,paintClock,accountWork,openedAt,openingDate,syncWalletSalary,accountMode,
    desktopChar,habitsApi,flushHabitWakeup,desktopNotesApi,refreshPlannedDesktopNote,
    currentCharacterSchedule,dailyCharacterFailures,dailyDates,refreshCharacterDaily,
    recoverAccountTask,settingsHub,senseApi,refreshSense,coreModelRequest,refreshGarden,
    invitationsApi,refreshDailyInvitation,completeDeliveries,inspected,phoneActive,phoneNews,
    updatePeekVisit,updateShopOrders,render,checkAccountContact});
  const {tick,finishPageSave,queueTimedCheck,startTimers}=timedWorkApi;
  render();
  completeDeliveries();
  startTimers();
  return go;
}
