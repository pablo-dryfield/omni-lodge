import express, { Router } from 'express';
import authenticateJWT from '../middleware/authMiddleware.js';
import * as sessionController from '../controllers/sessionController.js';
import { myStaffFreeAccount } from '../controllers/staffFreeEntryController.js';
import multer from 'multer';
import { readOwnAccount, updateOwnAccount } from '../controllers/ownAccountController.js';

const router: Router = express.Router();
const photoUpload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 10 * 1024 * 1024, files: 1, fields: 14 } });

router.get('/', authenticateJWT, sessionController.checkSession);
router.get('/profile-photo', authenticateJWT, sessionController.streamSessionProfilePhoto);
router.get('/account', authenticateJWT, readOwnAccount);
router.put('/account', authenticateJWT, photoUpload.single('profilePhoto'), updateOwnAccount);
router.get('/staff-free-entries', authenticateJWT, myStaffFreeAccount);

export default router;
