'use strict';
function apiError(body,httpStatus){
 const error=Error('TIKTOK_API_FAILED'),code=body?.error?.code,log=body?.error?.log_id;
 error.tiktokCode=typeof code==='string'&&/^[a-z0-9_]{1,100}$/.test(code)&&code!=='ok'?code:'tiktok_api_error';
 if(typeof log==='string'&&/^[a-zA-Z0-9_-]{1,160}$/.test(log))error.tiktokLogId=log;
 error.httpStatus=httpStatus;return error;
}
function failureDetails(error,phase){
 return {status:phase==='TRANSFER'?'TRANSFER_FAILED':error.tiktokCode?'REJECTED':'UNKNOWN',failureStage:phase,
  failReason:error.tiktokCode||(['VIDEO_TRANSFER_FAILED','INVALID_UPLOAD_URL'].includes(error.message)?error.message.toLowerCase():phase==='TRANSFER'?'video_transfer_unconfirmed':'initialization_unconfirmed'),
  ...(error.tiktokLogId?{tiktokLogId:error.tiktokLogId}:{})};
}
module.exports={apiError,failureDetails};
