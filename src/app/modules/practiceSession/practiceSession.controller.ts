import httpStatus from 'http-status';
import catchAsync from '../../utils/catchAsync';
import sendResponse from '../../utils/sendResponse';
import { practiceSessionService } from './practiceSession.service';
import { TPracticeSession } from './practiceSession.interface';

const toSessionJson = (s: TPracticeSession) => ({
  clientSessionId: s.clientSessionId,
  practiceId: s.practiceId.toString(),
  status: s.status,
  startedAt: s.startedAt,
  completedAt: s.completedAt,
  listenedSeconds: s.listenedSeconds,
  selectedMinutes: s.selectedMinutes ?? null,
});

const startSession = catchAsync(async (req, res) => {
  const session = await practiceSessionService.startSession(req.user.userId, req.body);
  sendResponse(res, {
    statusCode: httpStatus.OK,
    success: true,
    message: 'Session started',
    data: toSessionJson(session),
  });
});

const updateProgress = catchAsync(async (req, res) => {
  const session = await practiceSessionService.updateProgress(
    req.user.userId,
    req.params.clientSessionId,
    req.body.listenedSeconds,
  );
  sendResponse(res, {
    statusCode: httpStatus.OK,
    success: true,
    message: 'Progress saved',
    data: toSessionJson(session),
  });
});

const completeSession = catchAsync(async (req, res) => {
  const summary = await practiceSessionService.completeSession(
    req.user.userId,
    req.params.clientSessionId,
    req.body,
  );
  sendResponse(res, {
    statusCode: httpStatus.OK,
    success: true,
    message: 'Session completed',
    data: summary,
  });
});

export const practiceSessionController = {
  startSession,
  updateProgress,
  completeSession,
};
