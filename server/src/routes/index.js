const express = require('express');
const rateLimit = require('express-rate-limit');
const { isLoggedIn } = require('../middleware/auth');
const { attachmentUpload } = require('../middleware/upload');
const auth = require('../controllers/auth.controller');
const users = require('../controllers/user.controller');
const chats = require('../controllers/chat.controller');
const messages = require('../controllers/message.controller');

const router = express.Router();
const authLimiter = rateLimit({ windowMs: 15 * 60 * 1000, limit: 50, standardHeaders: true, legacyHeaders: false, message: { success: false, message: 'Too many attempts, try again later' } });

router.get('/health', (_req, res) => res.json({ ok: true }));

router.post('/auth/register', authLimiter, auth.register);
router.post('/auth/login', authLimiter, auth.login);
router.get('/auth/me', isLoggedIn, auth.me);

router.get('/users', isLoggedIn, users.searchUsers);
router.patch('/users/me', isLoggedIn, users.updateMe);
router.post('/users/me/avatar', isLoggedIn, users.avatarUploadMiddleware, users.uploadAvatar);

router.get('/chats', isLoggedIn, chats.listChats);
router.post('/chats', isLoggedIn, chats.accessChat);
router.post('/chats/group', isLoggedIn, chats.createGroupChat);
router.get('/chats/:chatId', isLoggedIn, chats.getChat);
router.patch('/chats/:chatId/settings', isLoggedIn, chats.updateChatSettings);
router.patch('/chats/:chatId/group', isLoggedIn, chats.renameGroup);
router.post('/chats/:chatId/members', isLoggedIn, chats.addGroupMembers);
router.delete('/chats/:chatId/members/:memberId', isLoggedIn, chats.removeGroupMember);
router.post('/chats/:chatId/leave', isLoggedIn, chats.leaveGroup);

router.get('/messages/:chatId/search', isLoggedIn, messages.searchMessages);
router.get('/messages/:chatId/around/:messageId', isLoggedIn, messages.aroundMessage);
router.get('/messages/:chatId', isLoggedIn, messages.listMessages);
router.put('/messages/read/:chatId', isLoggedIn, messages.markChatRead);
router.post('/messages/attachments', isLoggedIn, attachmentUpload, messages.sendAttachments);
router.patch('/messages/:messageId', isLoggedIn, messages.editMessage);
router.post('/messages/:messageId/delete', isLoggedIn, messages.deleteMessage);
router.post('/messages/:messageId/react', isLoggedIn, messages.reactToMessage);
router.post('/messages/:messageId/star', isLoggedIn, messages.starMessage);
router.get('/messages/starred/list', isLoggedIn, messages.listStarred);
router.post('/messages/:messageId/forward', isLoggedIn, messages.forwardMessage);

module.exports = router;


