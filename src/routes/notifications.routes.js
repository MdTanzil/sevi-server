const express = require("express");
const verifyToken = require("../middlewares/verifyToken");
const {
  getNotifications,
  markNotificationRead,
  markAllNotificationsRead,
  deleteNotification,
  deleteReadNotifications,
} = require("../controllers/notifications.controller");

const router = express.Router();

// "read-all" must come before ":id/read" — otherwise Express would treat
// "read-all" as a notification id. Likewise "read" must come before
// ":id" for the delete routes.
router.get("/notifications", verifyToken, getNotifications);
router.patch(
  "/notifications/read-all",
  verifyToken,
  markAllNotificationsRead
);
router.patch("/notifications/:id/read", verifyToken, markNotificationRead);
router.delete("/notifications/read", verifyToken, deleteReadNotifications);
router.delete("/notifications/:id", verifyToken, deleteNotification);

module.exports = router;
