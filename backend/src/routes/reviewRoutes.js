"use strict";
const express=require("express");
const {protect}=require("../middleware/authMiddleware");
const {getTutorReviews,reviewAction}=require("../controllers/reviewController");
const router=express.Router();
router.get("/tutor/:tutorId",getTutorReviews);
router.post("/",protect,reviewAction);
// Previous unrestricted review mutation routes intentionally retired.
// Session identity is required for edits as well as new submissions.
router.put("/:id",protect,(_req,res)=>res.status(410).json({success:false,message:"Update reviews from the completed session."}));
router.delete("/:id",protect,(_req,res)=>res.status(410).json({success:false,message:"Use review moderation."}));
module.exports=router;
